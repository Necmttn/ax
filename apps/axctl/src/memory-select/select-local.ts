// ============================================================================
// Memory selection POC - the two LOCAL methods.
//
// `existing` replays what ax does today: the `shouldInjectFileMemory`
// predicate (which never sees the task text) and the renderer's section order.
// `baseline` is the simple local ranking: task-token overlap, guards on.
// Neither opens a network connection.
// ============================================================================
import type { PriorFileSession } from "../context/file-evidence-types.ts";
import { queryTokens } from "../context/file-evidence-rank.ts";
import { shouldInjectFileMemory } from "../hooks/file-context-hook.ts";
import type { Exclusion, MemoryPacket, SelectionAudit, SelectionMethod } from "./model.ts";
import {
    applyGuards,
    CONTEXT_BUDGET,
    fitBudget,
    type PreparedCandidate,
    type PreparedRequest,
    type RankedCandidate,
} from "./prepare.ts";

export function baseAudit(prepared: PreparedRequest, latency_ms: number): SelectionAudit {
    return {
        request_hash: prepared.request_hash,
        candidate_hashes: Object.fromEntries(prepared.candidates.map((c) => [c.candidate.id, c.input_hash])),
        redaction_rules: prepared.redaction_rules,
        budget: CONTEXT_BUDGET,
        question_version: null,
        model_requested: null,
        models_answered: [],
        usage: { input_tokens: 0, output_tokens: 0, calls: 0, failed_calls: 0 },
        latency_ms,
        calls: [],
    };
}

export function buildPacket(input: {
    readonly method: SelectionMethod;
    readonly prepared: PreparedRequest;
    readonly ranked: readonly RankedCandidate[];
    readonly exclusions: readonly Exclusion[];
    readonly audit: SelectionAudit;
    readonly status?: MemoryPacket["status"] | undefined;
    readonly guards?: boolean | undefined;
}): MemoryPacket {
    const fitted = fitBudget(input.ranked);
    return {
        method: input.method,
        guards: input.guards ?? input.method !== "existing",
        status: input.status ?? (fitted.items.length > 0 ? "ok" : "empty"),
        task: input.prepared.task,
        repository: input.prepared.repository,
        files: input.prepared.files,
        as_of: input.prepared.as_of,
        items: fitted.items,
        exclusions: [...input.exclusions, ...fitted.exclusions],
        context_chars: fitted.context_chars,
        audit: input.audit,
    };
}

const newestFirst = (a: PreparedCandidate, b: PreparedCandidate): number =>
    (b.candidate.source_ts ?? "").localeCompare(a.candidate.source_ts ?? "");

const sessionStub = (item: PreparedCandidate): PriorFileSession => ({
    session: item.candidate.source.id,
    title: null,
    project: null,
    source: null,
    weight: item.candidate.high_signal ? 3 : 0,
    files_touched: 0,
    top_files: [],
    produced_commits: 0,
    delivery_status: null,
    review_pain: null,
    pr_size: null,
    pr_title: null,
    merged_to_main: false,
    user_turns: 0,
    assistant_turns: 0,
    corrections: 0,
    interruptions: 0,
    duration_ms: null,
    hands_free_ms: null,
    last_seen: item.candidate.source_ts,
});

/** Today's behavior. NO guards and NO task text, on purpose: the comparison
 *  must show what the current path would put in front of an agent. */
export function selectExisting(prepared: PreparedRequest): MemoryPacket {
    const started = performance.now();
    // Production retrieval is FILE-SCOPED: the hook only ever loads evidence
    // joined to the files in hand. Replaying the predicate over a whole
    // shortlist would show items the real path can never retrieve, so the
    // replay sees only candidates recorded for one of the task's files.
    const taskFiles = new Set(prepared.files);
    const scoped = prepared.candidates.filter((c) => c.scope_files.some((file) => taskFiles.has(file)));
    const unscoped: Exclusion[] = prepared.candidates
        .filter((c) => !scoped.includes(c))
        .map((c) => ({ candidate_id: c.candidate.id, code: "existing_not_file_scoped" as const }));
    const ofKind = (kind: string) => scoped.filter((c) => c.candidate.kind === kind).sort(newestFirst);
    const corrections = ofKind("correction");
    const commits = ofKind("commit");
    const sessions = ofKind("prior_session");
    const decision = shouldInjectFileMemory({
        files: prepared.files,
        priorFileSessions: sessions.map(sessionStub),
        // The predicate reads only the lengths of these two lists.
        corrections: corrections.map((c) => ({
            turn_id: c.candidate.source.id,
            session_id: c.candidate.source.session_id ?? "",
            ts: c.candidate.source_ts,
            text: c.excerpt,
            delivery_status: null,
            pr_title: null,
        })),
        commits: commits.map((c) => ({
            commit_id: c.candidate.source.id,
            sha: c.candidate.source.sha ?? null,
            message: c.excerpt,
            ts: c.candidate.source_ts,
        })),
    });
    if (!decision.inject) {
        return buildPacket({
            method: "existing",
            prepared,
            ranked: [],
            exclusions: [...unscoped, ...scoped.map((c) => ({
                candidate_id: c.candidate.id,
                code: "existing_no_inject" as const,
                detail: decision.reason,
            }))],
            audit: baseAudit(prepared, performance.now() - started),
        });
    }
    // renderFileMemoryBlock: corrections, then commits; sessions only as the
    // fallback when neither exists. `note` candidates have no section today.
    const ordered = corrections.length + commits.length > 0 ? [...corrections, ...commits] : sessions;
    const ranked: RankedCandidate[] = ordered.map((item) => ({
        item,
        reason_codes: ["existing_signal_order"],
        scores: {},
    }));
    return buildPacket({
        method: "existing",
        prepared,
        ranked,
        exclusions: unscoped,
        audit: baseAudit(prepared, performance.now() - started),
    });
}

/** Fixed before the evaluation split is scored. Share of task tokens that
 *  must appear in the excerpt for the baseline to select it. */
export const BASELINE_MIN_OVERLAP = 0.25;

export function lexicalOverlap(task: string, files: readonly string[], excerpt: string): number {
    const basenames = files.map((file) => (file.split("/").at(-1) ?? file).replace(/\.[a-z]+$/i, ""));
    const wanted = queryTokens([task, ...basenames].join(" "));
    if (wanted.length === 0) return 0;
    const have = new Set(excerpt.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean));
    const hits = wanted.filter((token) => have.has(token)).length;
    return hits / wanted.length;
}

export function selectBaseline(prepared: PreparedRequest, guards = true): MemoryPacket {
    const started = performance.now();
    const guarded = applyGuards(prepared, guards);
    const exclusions: Exclusion[] = [...guarded.exclusions];
    const scored = guarded.eligible.map((item) => ({
        item,
        lexical: lexicalOverlap(prepared.task, prepared.files, item.excerpt),
    }));
    const ranked: RankedCandidate[] = [];
    for (const entry of scored.sort((a, b) => b.lexical - a.lexical || newestFirst(a.item, b.item))) {
        if (entry.lexical < BASELINE_MIN_OVERLAP) {
            exclusions.push({ candidate_id: entry.item.candidate.id, code: "below_threshold" });
            continue;
        }
        ranked.push({ item: entry.item, reason_codes: ["lexical_overlap"], scores: { lexical: entry.lexical } });
    }
    return buildPacket({
        method: "baseline",
        guards,
        prepared,
        ranked,
        exclusions,
        audit: baseAudit(prepared, performance.now() - started),
    });
}
