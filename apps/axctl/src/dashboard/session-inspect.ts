/**
 * Build a SessionInspectPayload by reading the JSONL transcript file for the
 * given session id and dissecting each message's text into typed spans.
 *
 * Used by `/api/sessions/:id/inspect` and reused by
 * `scripts/prototypes/ax-session-inspect.ts`.
 */

import { Data, Effect, FileSystem, Schema, type Path } from "effect";
import { dissectTurn, type TurnSpan } from "../ingest/turn-dissect.ts";
import { extractCodexJsonlLines, isCodexTurnUsageAggregated, type CodexTurnTokenUsage } from "../ingest/codex.ts";
import { estimateCost } from "../ingest/model-pricing.ts";
import { turnRecordKey } from "@ax/lib/ids";
import { CacheRead } from "@ax/lib/duckdb/seam";
import { NumberFromBigIntColumn, TimestampColumn, JsonArrayColumn } from "@ax/lib/duckdb/columns";
import { cacheRows, cacheFirst, runCacheSingleQuery } from "@ax/lib/duckdb/query";
import { decodeJsonRecordOrNull, encodeJson } from "@ax/lib/decode";
import { resolveTurnContent, resolveTurnContentForSourceRefs } from "../queries/session-turn-content.ts";
import { sessionTokenUsageCacheQuery } from "../queries/session-detail-cache.ts";
import { locateTranscript, type TranscriptNotFoundError } from "@ax/lib/transcript-locator";
import type {
    HookFireDto,
    InspectSpanDto,
    InspectSpanKind,
    InspectTurnContentDto,
    InspectTurnDto,
    InspectTrajectoryRecordDto,
    SessionInspectPayload,
    SessionTokenUsageDetail,
    SpawnMeta,
    SpawnedChild,
    ToolCallDto,
    TurnTokenUsageDetail,
} from "@ax/lib/shared/dashboard-types";
import { categoryOf } from "@ax/lib/shared/tool-presentation";
import { clampPagination, type PaginationConfig } from "@ax/lib/shared/pagination";
import { toBareSessionId } from "@ax/lib/shared/session-id";

const INSPECT_TURNS_PAGINATION: PaginationConfig = { defaultLimit: 2000, maxLimit: 2000 };

export class SessionInspectReadError extends Data.TaggedError("SessionInspectReadError")<{
    readonly path: string;
    readonly message: string;
    readonly cause: unknown;
}> {}

export interface JsonlContentBlock {
    type: string;
    text?: string;
    content?: unknown;
    name?: string;
    input?: unknown;
}

interface JsonlMessage {
    type: string;
    timestamp?: string;
    sessionId?: string;
    cwd?: string;
    message?: {
        role?: string;
        content?: string | JsonlContentBlock[];
    };
}

function isSubagentLifecycleText(text: string): boolean {
    const trimmed = text.trimStart();
    return trimmed.startsWith("<task-notification>") ||
        trimmed.startsWith("<subagent_notification>");
}

function toolResultContentToText(content: unknown): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return (content as Array<{ text?: string }>)
            .map((b) => b.text ?? "")
            .join("");
    }
    return "";
}

export function jsonlBlockToInspectorText(block: JsonlContentBlock): string {
    if (block.type === "text" && typeof block.text === "string") return block.text;
    if (block.type === "tool_result") {
        const innerText = toolResultContentToText(block.content);
        if (isSubagentLifecycleText(innerText)) return innerText;
        if (innerText) return `<local-command-stdout>${innerText}</local-command-stdout>`;
        return "<local-command-stdout></local-command-stdout>";
    }
    if (block.type === "tool_use") {
        const name = block.name ? ` name="${block.name.replace(/"/g, "")}"` : "";
        const input = encodeJson(block.input ?? {});
        const clipped = input.length > 400 ? `${input.slice(0, 400)}...` : input;
        return `<tool_use${name}>${clipped}</tool_use>`;
    }
    return "";
}

function dominantKind(spans: readonly TurnSpan[], fallback: InspectSpanKind): InspectSpanKind {
    if (spans.length === 0) return fallback;
    const sizes = new Map<InspectSpanKind, number>();
    for (const s of spans) sizes.set(s.kind, (sizes.get(s.kind) ?? 0) + s.text.length);
    let best: InspectSpanKind = fallback;
    let bestSize = -1;
    for (const [k, sz] of sizes) {
        if (sz > bestSize) { best = k; bestSize = sz; }
    }
    return best;
}

const toSpanDto = (s: TurnSpan): InspectSpanDto =>
    s.label !== undefined ? { kind: s.kind, text: s.text, label: s.label } : { kind: s.kind, text: s.text };

function contentMatchesText(content: InspectTurnContentDto | undefined, text: string): boolean {
    if (!content) return false;
    const sample = text.trimStart().slice(0, 240);
    if (!sample) return false;
    const rootText = content.blocks
        .filter((block) => block.parent_seq == null)
        .map((block) => block.text ?? "")
        .join("\n")
        .trimStart();
    if (!rootText) return false;
    return rootText.startsWith(sample) || sample.startsWith(rootText.slice(0, 240));
}

function findTurnContent(
    turnContent: Map<number, InspectTurnContentDto>,
    currentSeq: number,
    text: string,
): InspectTurnContentDto | null {
    // JSONL inspector turns are zero-based and omit some normalized DB rows
    // (reasoning frames, provider-native internals). Prefer nearby DB turn
    // seqs, but only attach when the parsed block text actually matches the
    // rendered raw text; otherwise a missing DB seq can shift all later blocks.
    const candidates = [currentSeq + 1, currentSeq, currentSeq + 2, currentSeq - 1];
    for (const seq of candidates) {
        const content = turnContent.get(seq);
        if (contentMatchesText(content, text)) return content ?? null;
    }
    for (const content of turnContent.values()) {
        if (contentMatchesText(content, text)) return content;
    }
    return null;
}

interface CanonicalTurn {
    readonly role: string;       // 'user' | 'assistant' | 'developer' | etc.
    readonly text: string;
    readonly ts: string | null;
    readonly toolCalls?: ReadonlyArray<ToolCallDto>;
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Build a ToolCallDto from a tool name + raw input (object | JSON string).
 *  `seq` is set to 0 here and overwritten with the turn's seq at assembly. */
function toToolCall(seq: number, name: string, rawInput: unknown): ToolCallDto {
    let input = asRecord(rawInput);
    if (input === null && typeof rawInput === "string") {
        const parsed = decodeJsonRecordOrNull(rawInput);
        if (parsed) input = parsed;
    }
    const command = input && typeof input.command === "string" ? input.command : null;
    return { seq, name, category: categoryOf(name), input, command, output_excerpt: null, has_error: false, tokens: null };
}

/** A recorded `tool_call` row, projected for the turn-toolcalls view. Mirrors
 *  `queries/session-detail.ts`'s `ShareTurnToolCall` shape (that file is
 *  chunk 2b's; this is a same-shaped LOCAL type, not an import, so this
 *  module never depends on queries/ for its DuckDB read path). */
export interface ShareTurnToolCall {
    readonly seq: number;
    readonly name: string;
    readonly command: string | null;
    /** JSON-encoded tool input/arguments, as recorded. */
    readonly input_json: string | null;
    readonly output: string | null;
    readonly has_error: boolean;
}

interface TimedTrajectoryTool {
    readonly id: string;
    readonly seq: number;
    readonly name: string;
    readonly ts: string;
    readonly duration_ms: number | null;
    readonly has_error: boolean;
}

const INPUT_KINDS = new Set<InspectSpanKind>([
    "user_input", "skill_context", "system_context", "wrapper_instruction",
    "hook_injection", "pasted_reference", "subagent_task",
]);

/** Build independent time records. Tool calls never add an input or model
 *  record. Text records with no valid clock stay in the transcript only. */
export function buildTrajectoryRecords(
    turns: readonly InspectTurnDto[],
    timedTools: readonly TimedTrajectoryTool[] = [],
): InspectTrajectoryRecordDto[] {
    const records: InspectTrajectoryRecordDto[] = [];
    for (const turn of turns) {
        if (!turn.ts || !Number.isFinite(Date.parse(turn.ts))) continue;
        const kind = INPUT_KINDS.has(turn.semantic_role)
            ? "input"
            : turn.semantic_role === "assistant_text" || turn.semantic_role === "subagent_notification"
                ? "model"
                : null;
        if (kind) {
            records.push({
                id: `turn-${turn.seq}-${kind}`,
                kind,
                seq: turn.seq,
                started_at: turn.ts,
                duration_ms: null,
                title: `turn ${turn.seq} | ${turn.semantic_role.replaceAll("_", " ")}`,
            });
        }
    }

    if (timedTools.length > 0) {
        for (const tool of timedTools) {
            records.push({
                id: tool.id,
                kind: "tool",
                seq: Math.max(0, tool.seq - 1),
                started_at: tool.ts,
                duration_ms: tool.duration_ms,
                title: `turn ${Math.max(0, tool.seq - 1)} | tool: ${tool.name}`,
                status: tool.has_error ? "error" : "ok",
            });
        }
    } else {
        for (const turn of turns) {
            if (!turn.ts || !Number.isFinite(Date.parse(turn.ts))) continue;
            for (const [index, tool] of (turn.tool_calls ?? []).entries()) {
                records.push({
                    id: `turn-${turn.seq}-tool-${index}`,
                    kind: "tool",
                    seq: turn.seq,
                    started_at: turn.ts,
                    duration_ms: null,
                    title: `turn ${turn.seq} | tool: ${tool.name}`,
                    status: tool.has_error ? "error" : "ok",
                });
            }
        }
    }
    return records.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

/** Map a recorded `tool_call` row (the share-turn-toolcalls projection) to a
 *  `ToolCallDto`, mirroring the share exporter's `toShareToolCall`. `seq` is
 *  carried through from the row (the turn seq the call ran in) and rewritten to
 *  the display seq at assembly. Output comes from the stored excerpt (the live
 *  tool_result turns carry no text in the graph), which the renderer uses as
 *  its tool-card output fallback. */
export function shareTurnToolCallToDto(call: ShareTurnToolCall): ToolCallDto {
    let input: Record<string, unknown> | null = null;
    if (call.input_json) {
        const parsed = decodeJsonRecordOrNull(call.input_json);
        if (parsed) input = parsed;
    }
    return {
        seq: call.seq,
        name: call.name,
        category: categoryOf(call.name),
        input,
        command: call.command ?? null,
        output_excerpt: call.output ?? null,
        has_error: call.has_error,
        tokens: null,
    };
}

export function parseClaudeLine(line: string): CanonicalTurn | null {
    const entry = decodeJsonRecordOrNull(line) as JsonlMessage | null;
    if (entry === null) return null;
    if (entry.type !== "user" && entry.type !== "assistant") return null;
    const content = entry.message?.content;
    // tool_use blocks are captured structurally in `toolCalls` below, so they
    // must NOT also be baked into `text` (that would duplicate the call as a
    // raw <tool_use …> line next to the compact ToolRow). text/tool_result
    // blocks are unchanged.
    const text = typeof content === "string"
        ? content
        : Array.isArray(content)
            ? content.map((b) => b.type === "tool_use" ? "" : jsonlBlockToInspectorText(b)).join("")
            : "";
    const toolCalls = Array.isArray(content)
        ? content
            .filter((b): b is JsonlContentBlock => b.type === "tool_use" && typeof b.name === "string")
            .map((b) => toToolCall(0, b.name!, b.input))
        : [];
    // Keep tool-only turns: empty text but non-empty toolCalls is valid now.
    if (!text && toolCalls.length === 0) return null;
    return {
        role: entry.message?.role ?? entry.type,
        text,
        ts: entry.timestamp ?? null,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
    };
}

/** Codex JSONL line shape - payload.type drives semantics. */
interface CodexLine {
    timestamp?: string;
    type?: string;
    payload?: {
        type?: string;
        role?: string;
        content?: Array<{ type?: string; text?: string }>;
        name?: string;
        arguments?: string;
        output?: unknown;
        call_id?: string;
    };
}

export function codexContentToInspectorText(content: unknown): string {
    if (!Array.isArray(content)) return "";
    return content
        .map((b) => (b.type === "input_text" || b.type === "output_text") ? (b.text ?? "") : "")
        .filter((text) => text.length > 0)
        .join("\n");
}

export function parseCodexLine(line: string): CanonicalTurn | null {
    const entry = decodeJsonRecordOrNull(line) as CodexLine | null;
    if (entry === null) return null;
    const p = entry.payload;
    if (!p) return null;
    if (p.type === "message") {
        if (p.role !== "user" && p.role !== "assistant" && p.role !== "developer") return null;
        const text = codexContentToInspectorText(p.content);
        if (!text) return null;
        return { role: p.role, text, ts: entry.timestamp ?? null };
    }
    if (p.type === "function_call") {
        const name = p.name ?? "function";
        // The call is captured structurally in toolCalls; don't bake a raw
        // <tool_use …> text line (it would duplicate the compact ToolRow).
        // This branch returns regardless of empty text - it is not gated by
        // the `!text` guard - so the tool-only turn is retained.
        return {
            role: "assistant",
            text: "",
            ts: entry.timestamp ?? null,
            toolCalls: [toToolCall(0, name, p.arguments ?? "{}")],
        };
    }
    if (p.type === "function_call_output") {
        const out = typeof p.output === "string" ? p.output : encodeJson(p.output ?? {});
        return {
            role: "user",
            text: `<local-command-stdout>${out}</local-command-stdout>`,
            ts: entry.timestamp ?? null,
        };
    }
    return null;
}

interface ParentInfo {
    readonly parent_session: string | null;
    readonly parent_nickname: string | null;
}

interface ChildEdge {
    readonly session_id: string;
    readonly ts: string | null;
    readonly tool: string | null;
    readonly nickname: string | null;
}

/** Run metrics for one spawned child session, resolved from its normalized
 *  records (turn / tool_call / session_token_usage / session timestamps).
 *  All nullable - missing data or a failed stats query degrades to null. */
interface ChildStats {
    readonly turns: number | null;
    readonly tool_calls: number | null;
    readonly est_tokens: number | null;
    readonly cost_usd: number | null;
    readonly duration_ms: number | null;
}

/** Row schemas kept near their resolvers so the only thing the helper hides
 *  is the Effect.gen + Effect.catch ceremony - the SQL stays grep-able. */
const ParentDbRow = Schema.Struct({
    parent: Schema.String,
    nickname: Schema.NullOr(Schema.String),
});
const SessionMetaDbRow = Schema.Struct({
    project: Schema.NullOr(Schema.String),
    cwd: Schema.NullOr(Schema.String),
    raw_file: Schema.NullOr(Schema.String),
    source: Schema.NullOr(Schema.String),
});
const ChildEdgeDbRow = Schema.Struct({
    child: Schema.String,
    ts: Schema.NullOr(TimestampColumn),
    tool: Schema.NullOr(Schema.String),
    nickname: Schema.NullOr(Schema.String),
});
/** Batched subagent run-metrics over a list of child session ids. Four
 *  grouped queries (turns, tool_calls, token usage, session timestamps),
 *  one DuckDB statement per call (CacheRead has no multi-statement round
 *  trip), stitched together in JS by session id. */
const ChildTurnsDbRow = Schema.Struct({
    session: Schema.String,
    turns: NumberFromBigIntColumn,
});
const ChildToolCallsDbRow = Schema.Struct({
    session: Schema.String,
    tool_calls: NumberFromBigIntColumn,
});
const ChildTokenDbRow = Schema.Struct({
    session: Schema.String,
    estimated_tokens: Schema.NullOr(NumberFromBigIntColumn),
    estimated_cost_usd: Schema.NullOr(Schema.Number),
});
const ChildSessionDbRow = Schema.Struct({
    session: Schema.String,
    started_at: Schema.NullOr(TimestampColumn),
    ended_at: Schema.NullOr(TimestampColumn),
});
const HookFireDbRow = Schema.Struct({
    ts: TimestampColumn,
    event: Schema.String,
    file_path: Schema.String,
    inject: Schema.Boolean,
    reason: Schema.String,
    latency_ms: NumberFromBigIntColumn,
    injected_titles: JsonArrayColumn(Schema.String),
});
// (session_token_usage row shape/query reused from session-detail-cache.ts's
// sessionTokenUsageCacheQuery below - no local schema needed.)
const TURN_TOKEN_USAGE_COLUMNS = `seq, model, prompt_tokens, completion_tokens,
           cache_creation_input_tokens, cache_read_input_tokens,
           fresh_input_tokens, estimated_tokens,
           estimated_input_cost_usd, estimated_output_cost_usd,
           estimated_cache_creation_cost_usd, estimated_cache_read_cost_usd,
           estimated_cost_usd, pricing_source, usage_source, usage_quality`;

const TurnTokenUsageDbRow = Schema.Struct({
    seq: NumberFromBigIntColumn,
    model: Schema.NullOr(Schema.String),
    prompt_tokens: Schema.NullOr(NumberFromBigIntColumn),
    completion_tokens: Schema.NullOr(NumberFromBigIntColumn),
    cache_creation_input_tokens: Schema.NullOr(NumberFromBigIntColumn),
    cache_read_input_tokens: Schema.NullOr(NumberFromBigIntColumn),
    fresh_input_tokens: Schema.NullOr(NumberFromBigIntColumn),
    estimated_tokens: NumberFromBigIntColumn,
    estimated_input_cost_usd: Schema.NullOr(Schema.Number),
    estimated_output_cost_usd: Schema.NullOr(Schema.Number),
    estimated_cache_creation_cost_usd: Schema.NullOr(Schema.Number),
    estimated_cache_read_cost_usd: Schema.NullOr(Schema.Number),
    estimated_cost_usd: Schema.NullOr(Schema.Number),
    pricing_source: Schema.NullOr(Schema.String),
    usage_source: Schema.NullOr(Schema.String),
    usage_quality: Schema.NullOr(Schema.String),
});
type TurnTokenUsageRow = typeof TurnTokenUsageDbRow.Type;
const GraphTurnDbRow = Schema.Struct({
    seq: NumberFromBigIntColumn,
    role: Schema.String,
    ts: Schema.NullOr(TimestampColumn),
    text: Schema.NullOr(Schema.String),
});
interface GraphTurnRow {
    readonly seq: number;
    readonly role: string;
    readonly ts: string | Date | null;
    readonly text: string | null;
}
const GraphSessionHealthDbRow = Schema.Struct({
    turns: Schema.NullOr(NumberFromBigIntColumn),
});
interface GraphSessionHealthRow {
    readonly turns?: number | null;
}

/** Resolve the spawning parent of this session (codex spawn_agent / claude
 *  Task). Returns nulls if not a subagent. Defensive: swallows DB errors so
 *  the inspector still renders without graph attribution. */
const resolveParent = (sessionId: string): Effect.Effect<ParentInfo, never, CacheRead> =>
    cacheFirst(
        ParentDbRow,
        {
            sql: `SELECT in_id AS parent, nickname FROM spawned WHERE out_id = ? LIMIT 1`,
            params: [sessionId],
        },
        "session-inspect.resolve_parent",
    ).pipe(
        Effect.map((row) => ({
            parent_session: row?.parent ?? null,
            parent_nickname: row?.nickname ?? null,
        })),
    );

interface SessionMeta {
    readonly project: string | null;
    readonly cwd: string | null;
    readonly raw_file: string | null;
    readonly source: string | null;
}

/** The session's canonical project key + cwd, for the inspect header label.
 *  Defensive: swallows DB errors so the inspector still renders unlabelled. */
const resolveSessionMeta = (sessionId: string): Effect.Effect<SessionMeta, never, CacheRead> =>
    cacheFirst(
        SessionMetaDbRow,
        { sql: `SELECT project, cwd, raw_file, source FROM session WHERE id = ?`, params: [sessionId] },
        "session-inspect.resolve_session_meta",
    ).pipe(
        Effect.map((row) => ({
            project: row?.project ?? null,
            cwd: row?.cwd ?? null,
            raw_file: row?.raw_file ?? null,
            source: row?.source ?? null,
        })),
    );

/** Sessions this one spawned (its subagents). Same defensive shape as
 *  resolveParent - DB failure degrades to empty list. */
const resolveChildren = (sessionId: string): Effect.Effect<ReadonlyArray<ChildEdge>, never, CacheRead> =>
    cacheRows(
        ChildEdgeDbRow,
        {
            sql: `SELECT out_id AS child, ts, tool, nickname FROM spawned WHERE in_id = ? ORDER BY ts ASC`,
            params: [sessionId],
        },
        "session-inspect.resolve_children",
    ).pipe(
        Effect.map((rows) =>
            rows.map((r) => ({
                session_id: r.child,
                ts: r.ts ? r.ts.toISOString() : null,
                tool: r.tool ?? null,
                nickname: r.nickname ?? null,
            })),
        ),
    );

const toMs = (v: Date | null | undefined): number | null => {
    if (v == null) return null;
    const ms = v.getTime();
    return Number.isFinite(ms) ? ms : null;
};

/** Resolve run metrics for every spawned child. Four separate statements
 *  (CacheRead has no multi-statement round trip), run concurrently, stitched
 *  together in JS by session id. Returns a map keyed by child session id.
 *  Defensive: cacheRows already degrades a failed query to [] so the
 *  inspector still renders the spawn markers metric-less. */
const resolveChildStats = (
    childIds: ReadonlyArray<string>,
): Effect.Effect<ReadonlyMap<string, ChildStats>, never, CacheRead> =>
    Effect.gen(function* () {
        if (childIds.length === 0) return new Map<string, ChildStats>();
        const placeholders = childIds.map(() => "?").join(", ");
        const [turnRows, toolRows, tokenRows, sessionRows] = yield* Effect.all(
            [
                cacheRows(
                    ChildTurnsDbRow,
                    {
                        sql: `SELECT session, count(*) AS turns FROM turn WHERE session IN (${placeholders}) GROUP BY session`,
                        params: [...childIds],
                    },
                    "session-inspect.child_turns",
                ),
                cacheRows(
                    ChildToolCallsDbRow,
                    {
                        sql: `SELECT session, count(*) AS tool_calls FROM tool_call WHERE session IN (${placeholders}) GROUP BY session`,
                        params: [...childIds],
                    },
                    "session-inspect.child_tool_calls",
                ),
                cacheRows(
                    ChildTokenDbRow,
                    {
                        sql: `SELECT session, estimated_tokens, estimated_cost_usd FROM session_token_usage WHERE session IN (${placeholders})`,
                        params: [...childIds],
                    },
                    "session-inspect.child_tokens",
                ),
                cacheRows(
                    ChildSessionDbRow,
                    {
                        sql: `SELECT id AS session, started_at, ended_at FROM session WHERE id IN (${placeholders})`,
                        params: [...childIds],
                    },
                    "session-inspect.child_sessions",
                ),
            ],
            { concurrency: 4 },
        );

        const turnsByChild = new Map<string, number>();
        for (const r of turnRows) turnsByChild.set(r.session, r.turns);
        const toolsByChild = new Map<string, number>();
        for (const r of toolRows) toolsByChild.set(r.session, r.tool_calls);
        const tokensByChild = new Map<string, { est_tokens: number | null; cost_usd: number | null }>();
        for (const r of tokenRows) {
            tokensByChild.set(r.session, { est_tokens: r.estimated_tokens, cost_usd: r.estimated_cost_usd });
        }
        const durationByChild = new Map<string, number | null>();
        for (const r of sessionRows) {
            const start = toMs(r.started_at);
            const end = toMs(r.ended_at);
            durationByChild.set(r.session, start != null && end != null && end >= start ? end - start : null);
        }

        const out = new Map<string, ChildStats>();
        for (const id of childIds) {
            const tokens = tokensByChild.get(id);
            out.set(id, {
                turns: turnsByChild.get(id) ?? null,
                tool_calls: toolsByChild.get(id) ?? null,
                est_tokens: tokens?.est_tokens ?? null,
                cost_usd: tokens?.cost_usd ?? null,
                duration_ms: durationByChild.get(id) ?? null,
            });
        }
        return out;
    });

/** Fetch every hook_fire row for the session, ts-ordered. N is small
 *  (tens-to-hundreds in practice) so fetching whole-session is fine; the
 *  window filter happens after assigning stable idx so paginating doesn't
 *  shift the dom anchors. Degrades to [] on DB error - hook telemetry is
 *  decorative for the inspector, not load-bearing. */
const resolveHookFires = (sessionId: string): Effect.Effect<ReadonlyArray<HookFireDto>, never, CacheRead> =>
    cacheRows(
        HookFireDbRow,
        {
            sql: `SELECT ts, event, file_path, inject, reason, latency_ms, injected_titles
                  FROM hook_fire WHERE session = ? ORDER BY ts ASC`,
            params: [sessionId],
        },
        "session-inspect.hook_fires",
    ).pipe(
        Effect.map((rows) =>
            rows.map((row, idx) => ({
                idx,
                ts: row.ts.toISOString(),
                event: row.event,
                file_path: row.file_path,
                inject: row.inject,
                reason: row.reason,
                latency_ms: row.latency_ms,
                injected_titles: row.injected_titles ?? [],
            })),
        ),
    );

// Reuses the existing session-detail-cache.ts query (identical shape/SQL to
// what this resolver used to run itself) rather than duplicating it.
const resolveTokenUsage = (sessionId: string): Effect.Effect<SessionTokenUsageDetail | null, never, CacheRead> =>
    runCacheSingleQuery(sessionTokenUsageCacheQuery, { sessionId });

const mapTurnTokenUsageRow = (row: TurnTokenUsageRow): TurnTokenUsageDetail => ({
    seq: row.seq,
    model: row.model,
    prompt_tokens: row.prompt_tokens,
    completion_tokens: row.completion_tokens,
    cache_creation_input_tokens: row.cache_creation_input_tokens,
    cache_read_input_tokens: row.cache_read_input_tokens,
    fresh_input_tokens: row.fresh_input_tokens,
    estimated_tokens: row.estimated_tokens,
    estimated_input_cost_usd: row.estimated_input_cost_usd,
    estimated_output_cost_usd: row.estimated_output_cost_usd,
    estimated_cache_creation_cost_usd: row.estimated_cache_creation_cost_usd,
    estimated_cache_read_cost_usd: row.estimated_cache_read_cost_usd,
    estimated_cost_usd: row.estimated_cost_usd,
    pricing_source: row.pricing_source,
    usage_source: row.usage_source ?? "unknown",
    usage_quality: row.usage_quality ?? "unknown",
});

const resolveTurnTokenUsage = (sessionId: string): Effect.Effect<Map<number, TurnTokenUsageDetail>, never, CacheRead> =>
    cacheRows(
        TurnTokenUsageDbRow,
        { sql: `SELECT ${TURN_TOKEN_USAGE_COLUMNS} FROM turn_token_usage WHERE session = ? ORDER BY seq ASC`, params: [sessionId] },
        "session-inspect.turn_token_usage",
    ).pipe(
        Effect.map((rows) => new Map(rows.map((row) => [row.seq, mapTurnTokenUsageRow(row)]))),
    );

/** Same rows as resolveTurnTokenUsage, narrowed to a contiguous seq window -
 *  the DuckDB equivalent of the old materialized-record-list `FROM $refs`
 *  query (turn ids in that window are exactly seq in [offset+1, offset+limit],
 *  since DB turn seq is one-based and the window is contiguous). */
const resolveTurnTokenUsageForWindow = (
    sessionId: string,
    turnOffset: number,
    turnLimit: number,
): Effect.Effect<Map<number, TurnTokenUsageDetail>, never, CacheRead> => {
    if (turnLimit <= 0) return Effect.succeed(new Map<number, TurnTokenUsageDetail>());
    const minSeq = turnOffset + 1;
    const maxSeq = turnOffset + turnLimit;
    return cacheRows(
        TurnTokenUsageDbRow,
        {
            sql: `SELECT ${TURN_TOKEN_USAGE_COLUMNS} FROM turn_token_usage
                  WHERE session = ? AND seq BETWEEN ? AND ? ORDER BY seq ASC`,
            params: [sessionId, minSeq, maxSeq],
        },
        "session-inspect.turn_token_usage_window",
    ).pipe(
        Effect.map((rows) => new Map(rows.map((row) => [row.seq, mapTurnTokenUsageRow(row)]))),
    );
};

const turnSourceRefsForWindow = (
    sessionId: string,
    turnOffset: number,
    turnLimit: number,
): ReadonlyArray<string> => {
    const bare = toBareSessionId(sessionId);
    // DB turn records are one-based; the inspector API exposes zero-based
    // offsets/sequences. Fetch exactly the requested page by translating at
    // the storage seam.
    return Array.from({ length: turnLimit }, (_, i) => turnRecordKey(bare, turnOffset + i + 1));
};

/** Classification and totals use every turn. Pagination applies only after
 *  the complete session has been dissected and subagent tasks have been tagged. */
const resolveGraphSessionTurns = (
    sessionId: string,
): Effect.Effect<ReadonlyArray<GraphTurnRow>, never, CacheRead> =>
    cacheRows(
        GraphTurnDbRow,
        {
            sql: `SELECT seq, role, ts, text FROM turn
                  WHERE session = ? AND (text IS NOT NULL OR has_tool_use = true)
                  ORDER BY seq ASC`,
            params: [sessionId],
        },
        "session-inspect.graph_session_turns",
    ).pipe(
        Effect.map((rows) => rows.map((row) => ({ ...row, ts: row.ts ? row.ts.toISOString() : null }))),
    );

/** Same projection as `queries/session-detail.ts`'s (chunk 2b's)
 *  SESSION_SHARE_TURN_TOOLCALLS_SQL / sessionShareTurnToolCallsQuery - defined
 *  locally so this module's DuckDB read path never depends on queries/. */
const GraphTurnToolCallDbRow = Schema.Struct({
    seq: Schema.NullOr(NumberFromBigIntColumn),
    name: Schema.String,
    command_norm: Schema.NullOr(Schema.String),
    command_text: Schema.NullOr(Schema.String),
    input_json: Schema.NullOr(Schema.String),
    output_excerpt: Schema.NullOr(Schema.String),
    has_error: Schema.Boolean,
});

/** Per-turn tool calls for this session, keyed by the (1-based DB) turn seq the
 *  calls ran in - exactly the `tool_call.seq` written at ingest, which equals
 *  the issuing assistant turn's `turn.seq`. Mirrors the share exporter's
 *  `toShareToolCall` mapping so the live graph path and the share path render
 *  identical tool cards. `ToolCallDto.seq` is set to 0 here and rewritten with
 *  the turn's display seq at assembly (matching the JSONL path).
 *
 *  Defensive: cacheRows degrades a failed query to [] - turns still render,
 *  just without their tool cards (never crashes the inspector). */
const resolveGraphTurnToolCalls = (
    sessionId: string,
    turnOffset: number,
    turnLimit: number,
): Effect.Effect<ReadonlyMap<number, ToolCallDto[]>, never, CacheRead> => {
    if (turnLimit <= 0) return Effect.succeed(new Map<number, ToolCallDto[]>());
    const minSeq = turnOffset + 1;
    const maxSeq = turnOffset + turnLimit;
    return cacheRows(
        GraphTurnToolCallDbRow,
        {
            sql: `SELECT seq, name, command_norm, command_text, input_json, output_excerpt, has_error
                  FROM tool_call WHERE session = ? AND seq BETWEEN ? AND ? ORDER BY seq ASC`,
            params: [sessionId, minSeq, maxSeq],
        },
        "session-inspect.graph_turn_tool_calls",
    ).pipe(
        Effect.map((rows) => {
            const bySeq = new Map<number, ToolCallDto[]>();
            for (const row of rows) {
                if (row.seq === null) continue;
                const dto = shareTurnToolCallToDto({
                    seq: row.seq,
                    name: row.name,
                    command: row.command_norm ?? row.command_text,
                    input_json: row.input_json,
                    output: row.output_excerpt,
                    has_error: row.has_error,
                });
                const list = bySeq.get(row.seq) ?? [];
                list.push(dto);
                bySeq.set(row.seq, list);
            }
            return bySeq;
        }),
    );
};

const GraphTrajectoryToolDbRow = Schema.Struct({
    id: Schema.String,
    seq: Schema.NullOr(NumberFromBigIntColumn),
    name: Schema.String,
    ts: TimestampColumn,
    duration_ms: Schema.NullOr(NumberFromBigIntColumn),
    has_error: Schema.Boolean,
});

/** Full-session tool timing for the overview. This query is independent of
 *  transcript pagination and carries no tool input or output payload. */
const resolveGraphTrajectoryTools = (
    sessionId: string,
): Effect.Effect<ReadonlyArray<TimedTrajectoryTool>, never, CacheRead> =>
    cacheRows(
        GraphTrajectoryToolDbRow,
        {
            sql: `SELECT tc.id, tc.seq, tc.name, tc.ts,
                         CASE
                           WHEN tc.duration_ms IS NOT NULL THEN tc.duration_ms
                           WHEN result_event.ts >= tc.ts
                             THEN date_diff('millisecond', tc.ts, result_event.ts)
                           ELSE NULL
                         END AS duration_ms,
                         tc.has_error
                  FROM tool_call tc
                  LEFT JOIN agent_event call_event ON call_event.id = tc.agent_event
                  LEFT JOIN agent_event result_event
                    ON result_event.agent_session = call_event.agent_session
                   AND result_event.provider_event_id = 'function_call_output:' || tc.call_id
                  WHERE tc.session = ? ORDER BY tc.ts ASC`,
            params: [sessionId],
        },
        "session-inspect.trajectory_tools",
    ).pipe(Effect.map((rows) => rows.flatMap((row) => row.seq === null ? [] : [{
        id: row.id,
        seq: row.seq,
        name: row.name,
        ts: row.ts.toISOString(),
        duration_ms: row.duration_ms,
        has_error: row.has_error,
    }])));

const resolveGraphSessionHealth = (
    sessionId: string,
): Effect.Effect<GraphSessionHealthRow | null, never, CacheRead> =>
    cacheFirst(
        GraphSessionHealthDbRow,
        { sql: `SELECT turns FROM session_health WHERE session = ? LIMIT 1`, params: [sessionId] },
        "session-inspect.graph_session_health",
    );

function codexTurnUsageToDetail(usage: CodexTurnTokenUsage): TurnTokenUsageDetail {
    const cost = estimateCost({
        modelKey: usage.model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        cacheCreationInputTokens: usage.cacheCreationInputTokens,
        cacheReadInputTokens: usage.cacheReadInputTokens,
        estimatedTokens: usage.estimatedTokens,
        // `first_total` promptTokens is a cumulative sum, not one request's
        // context - see `isCodexTurnUsageAggregated` (plan 003, fix round 1).
        ...(isCodexTurnUsageAggregated(usage) ? { aggregated: true } : {}),
    });
    return {
        seq: usage.seq,
        model: usage.model,
        prompt_tokens: usage.promptTokens,
        completion_tokens: usage.completionTokens,
        cache_creation_input_tokens: usage.cacheCreationInputTokens,
        cache_read_input_tokens: usage.cacheReadInputTokens,
        fresh_input_tokens: usage.freshInputTokens,
        estimated_tokens: usage.estimatedTokens,
        estimated_input_cost_usd: cost.inputUsd,
        estimated_output_cost_usd: cost.outputUsd,
        estimated_cache_creation_cost_usd: cost.cacheCreationUsd,
        estimated_cache_read_cost_usd: cost.cacheReadUsd,
        estimated_cost_usd: cost.totalUsd,
        pricing_source: cost.pricingSource,
        usage_source: usage.usageSource,
        usage_quality: usage.usageQuality,
    };
}

function deriveCodexTurnTokenUsage(raw: string): Map<number, TurnTokenUsageDetail> {
    const extracted = extractCodexJsonlLines(raw.split("\n"));
    const usages = extracted?.turnTokenUsages ?? [];
    return new Map(usages.map((usage) => [usage.seq, codexTurnUsageToDetail(usage)]));
}

/** Spawn args parsed out of a parent tool_use call. Keyed by call_id when
 *  available (codex), else by ts so we can match approximately. */
interface SpawnCall {
    readonly ts: string | null;
    readonly call_id: string | null;
    readonly meta: SpawnMeta;
}

const SPAWN_TOOLS = new Set(["spawn_agent", "Task"]);

/** Full brief text - the SPA decides whether to clip for display. Cap at 20k
 *  chars defensively so a runaway prompt can't bloat the payload. */
function fullBrief(s: unknown): string | null {
    if (typeof s !== "string") return null;
    const trimmed = s.trim();
    if (!trimmed) return null;
    return trimmed.length <= 20_000 ? trimmed : `${trimmed.slice(0, 19_999)}…`;
}

function parseSpawnArgs(provider: "codex" | "claude", name: string, argsJson: unknown): SpawnMeta | null {
    if (!SPAWN_TOOLS.has(name)) return null;
    let args: Record<string, unknown> = {};
    if (typeof argsJson === "string") {
        const parsed = decodeJsonRecordOrNull(argsJson);
        if (parsed === null) return null;
        args = parsed;
    } else if (argsJson && typeof argsJson === "object") {
        args = argsJson as Record<string, unknown>;
    }
    if (provider === "codex") {
        return {
            provider: "codex",
            agent_type: typeof args.agent_type === "string" ? args.agent_type : null,
            fork_context: typeof args.fork_context === "boolean" ? args.fork_context : null,
            reasoning_effort: typeof args.reasoning_effort === "string" ? args.reasoning_effort : null,
            brief: fullBrief(args.message),
        };
    }
    // Claude Code Task: subagent_type, prompt, description
    return {
        provider: "claude",
        agent_type: typeof args.subagent_type === "string" ? args.subagent_type : null,
        fork_context: null,
        reasoning_effort: null,
        brief: fullBrief(args.prompt) ?? fullBrief(args.description),
    };
}

/** Best-effort: find the turn whose ts is the closest match to the spawn
 *  timestamp (within 60 s, prefer the turn at-or-just-before the spawn). */
function anchorChildToTurn(
    turns: ReadonlyArray<InspectTurnDto>,
    spawnTs: string | null,
): number | null {
    if (!spawnTs) return null;
    const spawnMs = new Date(spawnTs).getTime();
    if (!Number.isFinite(spawnMs)) return null;
    let best: number | null = null;
    let bestDelta = Infinity;
    for (const t of turns) {
        if (!t.ts) continue;
        const ms = new Date(t.ts).getTime();
        if (!Number.isFinite(ms)) continue;
        const delta = spawnMs - ms;
        // Prefer turns at-or-just-before the spawn (delta >= 0). Tolerate a
        // small overshoot for clock skew. Then minimise |delta|.
        if (delta < -5_000) continue;
        if (Math.abs(delta) > 60_000) continue;
        if (delta < bestDelta) {
            bestDelta = delta;
            best = t.seq;
        }
    }
    return best;
}

/** When the session has a parent, the first user-role turn whose dissected
 *  spans are entirely default-kind (no system/wrapper markers) is the task
 *  brief the parent passed in. Re-tag it as subagent_task. */
function applySubagentTaskTagging(
    turns: InspectTurnDto[],
    totals: Partial<Record<InspectSpanKind, number>>,
): void {
    for (const turn of turns) {
        if (turn.role !== "user") continue;
        if (turn.semantic_role !== "user_input") continue;
        // Skip the auto-injected <environment_context> envelope etc.
        const hasOnlyDefault = turn.spans.every((s) => s.kind === "user_input");
        if (!hasOnlyDefault || turn.char_count < 80) continue;
        // Found the brief: re-tag every span and update the semantic role.
        const retagged: InspectSpanDto[] = turn.spans.map((s) => {
            totals.user_input = (totals.user_input ?? 0) - s.text.length;
            totals.subagent_task = (totals.subagent_task ?? 0) + s.text.length;
            const dto: InspectSpanDto = s.label !== undefined
                ? { kind: "subagent_task", text: s.text, label: s.label }
                : { kind: "subagent_task", text: s.text };
            return dto;
        });
        (turn as { -readonly [K in keyof InspectTurnDto]: InspectTurnDto[K] }).semantic_role = "subagent_task";
        (turn as { -readonly [K in keyof InspectTurnDto]: InspectTurnDto[K] }).spans = retagged;
        return; // only the first qualifying message
    }
}

function hookFiresForTurnWindow(
    allHookFires: ReadonlyArray<HookFireDto>,
    turnSlice: ReadonlyArray<InspectTurnDto>,
    turnOffset: number,
    totalTurns: number,
): ReadonlyArray<HookFireDto> {
    const isFirstPage = turnOffset === 0;
    const isLastPage = turnOffset + turnSlice.length >= totalTurns;
    const firstTs = turnSlice.find((t) => t.ts)?.ts ?? null;
    const lastTs = [...turnSlice].reverse().find((t) => t.ts)?.ts ?? null;
    const firstMs = firstTs ? new Date(firstTs).getTime() : null;
    const lastMs = lastTs ? new Date(lastTs).getTime() : null;
    return allHookFires.filter((h) => {
        const hMs = new Date(h.ts).getTime();
        if (!Number.isFinite(hMs)) return false;
        // Before the window: include only on the first page.
        if (firstMs != null && hMs < firstMs) return isFirstPage;
        // After the window: include only on the last page.
        if (lastMs != null && hMs > lastMs) return isLastPage;
        // Within the [firstMs, lastMs] envelope - always include.
        // (If both bounds are null - all turns lack ts - keep everything
        // on the first page so the user still sees them.)
        if (firstMs == null && lastMs == null) return isFirstPage;
        return true;
    });
}

// ============================================================================
// Shared inspect assembly - the one place both source paths (graph rows and
// JSONL lines) turn resolved per-turn inputs into the wire DTO. Each path owns
// only its sourcing (seq scheme, tool-call/token resolution, empty-turn drop,
// spawn-meta matching); the assembly below is identical for both and pure
// (no DB), so it is the unit-test surface for the bug-prone bits.
// ============================================================================

export interface InspectTurnInput {
    readonly seq: number;
    readonly role: string;
    readonly text: string;
    readonly ts: string | null;
    /** Source-resolved tool calls; seqs are rewritten to the display seq here. */
    readonly toolCalls?: readonly ToolCallDto[] | undefined;
    /** Source-resolved per-turn token usage (graph: dbSeq lookup; JSONL: derived). */
    readonly tokenUsage: TurnTokenUsageDetail | null;
    readonly turnContent: Map<number, InspectTurnContentDto>;
}

/** Pure: dissect one turn's text, pick its semantic role, rewrite tool-call
 *  seqs, attach token usage + matched content. Returns the DTO plus its
 *  per-span char contributions so the caller folds them into its own totals
 *  (graph: page-only; JSONL: full-session). */
export function buildInspectTurn(input: InspectTurnInput): {
    readonly dto: InspectTurnDto;
    readonly contributions: Partial<Record<InspectSpanKind, number>>;
} {
    const fallbackKind: InspectSpanKind = input.role === "assistant" ? "assistant_text" : "user_input";
    const spans = dissectTurn(input.text, { defaultKind: fallbackKind });
    const semantic = dominantKind(spans, fallbackKind);
    const contributions: Partial<Record<InspectSpanKind, number>> = {};
    for (const s of spans) contributions[s.kind] = (contributions[s.kind] ?? 0) + s.text.length;
    const dto: InspectTurnDto = {
        seq: input.seq,
        role: input.role,
        semantic_role: semantic,
        ts: input.ts,
        char_count: input.text.length,
        raw_text: input.text,
        spans: spans.map(toSpanDto),
        token_usage: input.tokenUsage,
        content: findTurnContent(input.turnContent, input.seq, input.text),
        ...(input.toolCalls && input.toolCalls.length > 0
            ? { tool_calls: input.toolCalls.map((c) => ({ ...c, seq: input.seq })) }
            : {}),
    };
    return { dto, contributions };
}

/** Fold one turn's span contributions into a running totals map. */
function addContributions(
    target: Partial<Record<InspectSpanKind, number>>,
    contributions: Partial<Record<InspectSpanKind, number>>,
): void {
    for (const [kind, len] of Object.entries(contributions) as [InspectSpanKind, number][]) {
        target[kind] = (target[kind] ?? 0) + len;
    }
}

/** Pure: map resolved child edges + stats onto wire children. `metaForChild`
 *  is the only source-specific bit (graph has no JSONL to match spawn args, so
 *  it passes `() => null`; the JSONL path passes its ts-proximity matcher). */
export function buildInspectChildren(
    childrenEdges: readonly ChildEdge[],
    childStats: ReadonlyMap<string, ChildStats>,
    turns: readonly InspectTurnDto[],
    metaForChild: (ts: string | null) => SpawnMeta | null,
): SpawnedChild[] {
    return childrenEdges.map((edge) => {
        const stats = childStats.get(edge.session_id) ?? null;
        return {
            session_id: edge.session_id,
            ts: edge.ts,
            tool: edge.tool,
            nickname: edge.nickname,
            anchor_turn_seq: anchorChildToTurn(turns, edge.ts),
            meta: metaForChild(edge.ts),
            turns: stats?.turns ?? null,
            tool_calls: stats?.tool_calls ?? null,
            est_tokens: stats?.est_tokens ?? null,
            cost_usd: stats?.cost_usd ?? null,
            duration_ms: stats?.duration_ms ?? null,
        };
    });
}

/** Pure: the shared SessionInspectPayload shape both paths return. */
export function assembleInspectPayload(args: {
    readonly sessionId: string;
    readonly sourcePath: string;
    readonly project: string | null;
    readonly cwd: string | null;
    readonly totalChars: number;
    readonly tokenUsage: SessionTokenUsageDetail | null;
    readonly totalTurns: number;
    readonly turnOffset: number;
    readonly turnLimit: number;
    readonly turns: readonly InspectTurnDto[];
    readonly trajectoryRecords: readonly InspectTrajectoryRecordDto[];
    readonly totalsByKind: Partial<Record<InspectSpanKind, number>>;
    readonly parent: ParentInfo;
    readonly children: readonly SpawnedChild[];
    readonly hookFires: readonly HookFireDto[];
    readonly totalHookFires: number;
}): SessionInspectPayload {
    return {
        session_id: args.sessionId,
        source_path: args.sourcePath,
        project: args.project,
        cwd: args.cwd,
        total_chars: args.totalChars,
        token_usage: args.tokenUsage,
        total_turns: args.totalTurns,
        turn_window: { offset: args.turnOffset, limit: args.turnLimit },
        turns: args.turns,
        trajectory_records: args.trajectoryRecords,
        totals_by_kind: args.totalsByKind,
        parent_session: args.parent.parent_session,
        parent_nickname: args.parent.parent_nickname,
        children: args.children,
        hook_fires: args.hookFires,
        total_hook_fires: args.totalHookFires,
    };
}

// Every resolver in this function reads the published snapshot through
// CacheRead, resolveTurnContentForSourceRefs
// (queries/session-turn-content.ts) included.
const fetchGraphSessionInspect = (
    bareSessionId: string,
    turnOffset: number,
    turnLimit: number,
): Effect.Effect<SessionInspectPayload | null, never, CacheRead> =>
    Effect.gen(function* () {
        const turnSourceRefs = turnSourceRefsForWindow(bareSessionId, turnOffset, turnLimit);
        const [parent, sessionMeta, childrenEdges, allHookFires, tokenUsage, turnTokenUsage, graphTurns, health, turnContent, toolCallsByDbSeq, trajectoryTools] = yield* Effect.all([
            resolveParent(bareSessionId),
            resolveSessionMeta(bareSessionId),
            resolveChildren(bareSessionId),
            resolveHookFires(bareSessionId),
            resolveTokenUsage(bareSessionId),
            resolveTurnTokenUsageForWindow(bareSessionId, turnOffset, turnLimit),
            resolveGraphSessionTurns(bareSessionId),
            resolveGraphSessionHealth(bareSessionId),
            resolveTurnContentForSourceRefs(turnSourceRefs),
            resolveGraphTurnToolCalls(bareSessionId, turnOffset, turnLimit),
            resolveGraphTrajectoryTools(bareSessionId),
        ], { concurrency: "unbounded" });

        // Subagent run metrics, batched over the resolved child ids. Depends on
        // childrenEdges so it runs after the Effect.all above; degrades to an
        // empty map on failure (see resolveChildStats).
        const childStats = yield* resolveChildStats(childrenEdges.map((e) => e.session_id));

        const totalTurnsRaw = Number(health?.turns ?? 0);
        const totalTurns = Number.isFinite(totalTurnsRaw) && totalTurnsRaw > 0
            ? Math.trunc(totalTurnsRaw)
            : graphTurns.length;
        if (totalTurns <= 0) return null;
        if (graphTurns.length === 0 && turnOffset < totalTurns) return null;

        const classifiedTurns: InspectTurnDto[] = [];
        const turns: InspectTurnDto[] = [];
        const totals: Partial<Record<InspectSpanKind, number>> = {};
        const minPageSeq = turnOffset + 1;
        const maxPageSeq = turnOffset + turnLimit;
        for (const row of graphTurns) {
            const text = row.text ?? "";
            const dbSeq = Number(row.seq);
            const isOnPage = dbSeq >= minPageSeq && dbSeq <= maxPageSeq;
            // tool_call rows are keyed by their issuing turn's (1-based) DB seq.
            const turnToolCalls = isOnPage && Number.isFinite(dbSeq) ? toolCallsByDbSeq.get(dbSeq) : undefined;
            // Keep a pure tool_use turn (empty text) only when it actually
            // carries tool calls; genuinely-empty system/attachment turns that
            // slipped through the filter are still dropped.
            if (!text && !isOnPage) continue;
            if (!text && !(turnToolCalls && turnToolCalls.length > 0)) continue;
            // Display seq is the 0-based turn index (DB seq is 1-based).
            const seq = Number.isFinite(dbSeq) ? dbSeq - 1 : classifiedTurns.length;
            const { dto, contributions } = buildInspectTurn({
                seq,
                role: row.role,
                text,
                ts: row.ts instanceof Date ? row.ts.toISOString() : row.ts,
                toolCalls: turnToolCalls,
                tokenUsage: turnTokenUsage.get(dbSeq) ?? turnTokenUsage.get(seq) ?? null,
                turnContent,
            });
            addContributions(totals, contributions);
            classifiedTurns.push(dto);
            if (isOnPage) turns.push(dto);
        }

        if (parent.parent_session) applySubagentTaskTagging(classifiedTurns, totals);

        // Graph rows carry no JSONL to match spawn args against, so child meta
        // is always null here (the JSONL fallback path fills it in).
        const children = buildInspectChildren(childrenEdges, childStats, turns, () => null);
        const totalChars = Object.values(totals).reduce((sum, value) => sum + Number(value ?? 0), 0);

        return assembleInspectPayload({
            sessionId: bareSessionId,
            sourcePath: sessionMeta.raw_file ?? `graph:${bareSessionId}`,
            project: sessionMeta.project,
            cwd: sessionMeta.cwd,
            totalChars,
            tokenUsage,
            totalTurns,
            turnOffset,
            turnLimit,
            turns,
            trajectoryRecords: buildTrajectoryRecords(classifiedTurns, trajectoryTools),
            totalsByKind: totals,
            parent,
            children,
            hookFires: hookFiresForTurnWindow(allHookFires, turns, turnOffset, totalTurns),
            totalHookFires: allHookFires.length,
        });
    });

export interface FetchSessionInspectOptions {
    readonly turnOffset?: number;
    readonly turnLimit?: number;
}

/** Read the JSONL, dissect every user/assistant message, return a wire-format
 *  payload. Resolves parent session for subagent attribution.
 *
 *  When `turnLimit` is set, the returned `turns` is sliced to that window.
 *  `totals_by_kind` always reflects the full session - only `turns` is paged.
 *  This keeps the per-page payload small while preserving the legend %s. */
export const fetchSessionInspect = (
    sessionId: string,
    opts: FetchSessionInspectOptions = {},
): Effect.Effect<
    SessionInspectPayload,
    SessionInspectReadError | TranscriptNotFoundError,
    CacheRead | FileSystem.FileSystem | Path.Path
> =>
    Effect.gen(function* () {
        // Normalise inbound id at the seam so the rest of the function operates
        // on a bare id (also what we echo back as payload.session_id).
        const bareSessionId = toBareSessionId(sessionId);
        const { offset: turnOffset, limit: turnLimit } = clampPagination(
            { offset: opts.turnOffset, limit: opts.turnLimit },
            INSPECT_TURNS_PAGINATION,
        );
        const graphPayload = yield* fetchGraphSessionInspect(bareSessionId, turnOffset, turnLimit);
        if (graphPayload) return graphPayload;

        const [parent, sessionMeta, childrenEdges, allHookFires, turnContent, tokenUsage, turnTokenUsage, found] = yield* Effect.all([
            resolveParent(bareSessionId),
            resolveSessionMeta(bareSessionId),
            resolveChildren(bareSessionId),
            resolveHookFires(bareSessionId),
            resolveTurnContent(bareSessionId),
            resolveTokenUsage(bareSessionId),
            resolveTurnTokenUsage(bareSessionId),
            locateTranscript(bareSessionId),
        ], { concurrency: "unbounded" });
        // Subagent run metrics, batched over the resolved child ids. Depends on
        // childrenEdges so it runs after the Effect.all above; degrades to an
        // empty map on failure (see resolveChildStats).
        const childStats = yield* resolveChildStats(childrenEdges.map((e) => e.session_id));
        const fs = yield* FileSystem.FileSystem;
        // The read is the only failure source here; the rest of the body is
        // pure parsing. Preserve the original `Effect.tryPromise` behavior of
        // mapping ANY read failure into SessionInspectReadError.
        const raw = yield* fs.readFileString(found.path).pipe(
            Effect.catchTag("PlatformError", (err) =>
                new SessionInspectReadError({
                    path: found.path,
                    message: err.message,
                    cause: err,
                }),
            ),
        );
        const payload = ((): SessionInspectPayload => {
            const parseLine = found.harness === "codex" ? parseCodexLine : parseClaudeLine;
            const derivedTurnTokenUsage = found.harness === "codex"
                ? deriveCodexTurnTokenUsage(raw)
                : new Map<number, TurnTokenUsageDetail>();
            const tokenUsageForSeq = (currentSeq: number): TurnTokenUsageDetail | null =>
                turnTokenUsage.get(currentSeq + 1) ??
                turnTokenUsage.get(currentSeq) ??
                derivedTurnTokenUsage.get(currentSeq + 1) ??
                derivedTurnTokenUsage.get(currentSeq) ??
                null;

            const turns: InspectTurnDto[] = [];
            const totals: Partial<Record<InspectSpanKind, number>> = {};
            let totalChars = 0;
            let seq = 0;

            for (const line of raw.split("\n")) {
                if (!line.trim()) continue;
                const canonical = parseLine(line);
                if (!canonical) continue;
                const currentSeq = seq++;
                const { dto, contributions } = buildInspectTurn({
                    seq: currentSeq,
                    role: canonical.role,
                    text: canonical.text,
                    ts: canonical.ts,
                    toolCalls: canonical.toolCalls,
                    tokenUsage: tokenUsageForSeq(currentSeq),
                    turnContent,
                });
                addContributions(totals, contributions);
                totalChars += canonical.text.length;
                turns.push(dto);
            }

            // If this session was spawned, the parent's brief landed in the
            // first non-environment user message. Re-tag it so the dissector
            // view stops claiming it's "user input".
            if (parent.parent_session) applySubagentTaskTagging(turns, totals);

            // Harvest spawn-tool calls + their args from the raw JSONL so we
            // can attach metadata to each spawned child below.
            const provider: "codex" | "claude" = found.harness === "codex" ? "codex" : "claude";
            const spawnCalls: SpawnCall[] = [];
            for (const line of raw.split("\n")) {
                if (!line.trim()) continue;
                if (!line.includes("spawn_agent") && !line.includes("\"Task\"")) continue;
                const entry = decodeJsonRecordOrNull(line) as { timestamp?: string; payload?: { type?: string; name?: string; arguments?: string; call_id?: string }; message?: { content?: Array<{ type?: string; name?: string; input?: unknown; id?: string }> } } | null;
                if (entry === null) continue;
                if (provider === "codex") {
                    const p = entry.payload;
                    if (!p || p.type !== "function_call") continue;
                    const meta = parseSpawnArgs("codex", p.name ?? "", p.arguments);
                    if (!meta) continue;
                    spawnCalls.push({ ts: entry.timestamp ?? null, call_id: p.call_id ?? null, meta });
                } else {
                    const blocks = entry.message?.content;
                    if (!Array.isArray(blocks)) continue;
                    for (const b of blocks) {
                        if (b.type !== "tool_use" || b.name !== "Task") continue;
                        const meta = parseSpawnArgs("claude", b.name, b.input);
                        if (!meta) continue;
                        spawnCalls.push({ ts: entry.timestamp ?? null, call_id: b.id ?? null, meta });
                    }
                }
            }
            // Match each spawn call to the child whose spawn ts is closest.
            // (Children whose spawn fell outside the JSONL - e.g. cron-launched
            // agents - get meta=null.)
            const usedCallIdx = new Set<number>();
            const metaForChild = (childTs: string | null): SpawnMeta | null => {
                if (!childTs) return null;
                const childMs = new Date(childTs).getTime();
                if (!Number.isFinite(childMs)) return null;
                let bestIdx = -1;
                let bestDelta = Infinity;
                for (let i = 0; i < spawnCalls.length; i++) {
                    if (usedCallIdx.has(i)) continue;
                    const callTs = spawnCalls[i]!.ts;
                    if (!callTs) continue;
                    const ms = new Date(callTs).getTime();
                    if (!Number.isFinite(ms)) continue;
                    const delta = Math.abs(childMs - ms);
                    if (delta > 60_000) continue;
                    if (delta < bestDelta) { bestDelta = delta; bestIdx = i; }
                }
                if (bestIdx < 0) return null;
                usedCallIdx.add(bestIdx);
                return spawnCalls[bestIdx]!.meta;
            };

            const children = buildInspectChildren(childrenEdges, childStats, turns, metaForChild);

            // Slice turns to the requested window. The full session totals
            // (totals_by_kind, total_chars) are kept unchanged so the legend
            // remains accurate even when only a page of turns ships.
            const turnSlice = turns.slice(turnOffset, turnOffset + turnLimit);

            // Filter hook_fires to the ts range of the loaded turn slice so
            // the SPA can splice them in without pulling all hooks per page.
            // First page (offset=0) also gets any pre-first-turn hooks; last
            // page picks up any post-last-turn orphans.
            const hookFireSlice = hookFiresForTurnWindow(allHookFires, turnSlice, turnOffset, turns.length);

            return assembleInspectPayload({
                sessionId: bareSessionId,
                sourcePath: found.path,
                project: sessionMeta.project,
                cwd: sessionMeta.cwd,
                totalChars,
                tokenUsage,
                totalTurns: turns.length,
                turnOffset,
                turnLimit,
                turns: turnSlice,
                trajectoryRecords: buildTrajectoryRecords(turns),
                totalsByKind: totals,
                parent,
                children,
                hookFires: hookFireSlice,
                totalHookFires: allHookFires.length,
            });
        })();
        return payload;
    });
