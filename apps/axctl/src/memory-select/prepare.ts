// ============================================================================
// Memory selection POC - the shared front half every method runs.
//
// validate -> redact -> hash -> guard -> (method ranks) -> fit budget.
// Everything here is code, not a model: repository identity, explicit
// replacement links and source times are CHECKED, never judged.
// ============================================================================
import { Effect } from "effect";
import { normalizeGitRemoteUrl } from "../ingest/repository-identity.ts";
import { redactShareText } from "../share/redact.ts";
import {
    type CandidateScores,
    type Exclusion,
    InvalidSelectionRequest,
    MAX_CANDIDATES,
    type MemoryCandidate,
    MIN_CANDIDATES,
    type ReasonCode,
    type SelectedItem,
    type SelectionRequest,
} from "./model.ts";

/** One context budget, shared by every method. */
export const CONTEXT_BUDGET = {
    max_items: 3,
    max_item_chars: 300,
    max_total_chars: 750,
} as const;

const REDACTED = "[REDACTED_SECRET]";
const PEM_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

/** Candidate text leaves the machine only after this. Reuses the share
 *  redactor (the rules a published transcript already goes through) plus two
 *  shapes a transcript excerpt can carry that a share body rarely does. */
export function redactCandidateText(input: string): { readonly text: string; readonly rules: readonly string[] } {
    const base = redactShareText(input);
    const rules = new Set(base.rules);
    let text = base.text;
    text = text.replace(PEM_BLOCK, () => {
        rules.add("pem-private-key");
        return REDACTED;
    });
    text = text.replace(JWT, () => {
        rules.add("jwt");
        return REDACTED;
    });
    return { text, rules: [...rules].sort() };
}

/** Key-sorted JSON, so a hash does not depend on property order. */
export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

/** SHA-256 over Web Crypto: runtime-agnostic, and stable across bun upgrades
 *  (unlike `Bun.hash`), so a recorded hash stays comparable. */
export const sha256Hex = (text: string): Effect.Effect<string> =>
    Effect.promise(async () => {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    });

export function normalizeRepository(value: string): string {
    return normalizeGitRemoteUrl(value) ?? value.trim().toLowerCase();
}

export interface PreparedCandidate {
    readonly candidate: MemoryCandidate;
    /** Redacted excerpt - the only text any method ranks, sends or renders. */
    readonly excerpt: string;
    /** Redacted scope paths (an absolute path can carry a home directory). */
    readonly scope_files: readonly string[];
    readonly input_hash: string;
}

export interface PreparedRequest {
    readonly task: string;
    readonly repository: string;
    readonly files: readonly string[];
    readonly as_of: string | null;
    readonly candidates: readonly PreparedCandidate[];
    readonly request_hash: string;
    readonly redaction_rules: readonly string[];
}

export interface PrepareOptions {
    /** A snapshot lookup can honestly return fewer than MIN_CANDIDATES. */
    readonly allowFewCandidates?: boolean;
}

export const prepareRequest = (
    request: SelectionRequest,
    options: PrepareOptions = {},
): Effect.Effect<PreparedRequest, InvalidSelectionRequest> =>
    Effect.gen(function* () {
        const task = redactCandidateText(request.task.trim());
        if (task.text.length === 0) {
            return yield* new InvalidSelectionRequest({ message: "task is empty" });
        }
        if (request.repository.trim().length === 0) {
            return yield* new InvalidSelectionRequest({ message: "repository is empty" });
        }
        const count = request.candidates.length;
        if (count > MAX_CANDIDATES) {
            return yield* new InvalidSelectionRequest({ message: `${count} candidates; the limit is ${MAX_CANDIDATES}` });
        }
        if (count < MIN_CANDIDATES && !options.allowFewCandidates) {
            return yield* new InvalidSelectionRequest({ message: `${count} candidates; the minimum is ${MIN_CANDIDATES}` });
        }
        const seen = new Set<string>();
        for (const candidate of request.candidates) {
            if (candidate.id.trim().length === 0) {
                return yield* new InvalidSelectionRequest({ message: "a candidate has an empty id" });
            }
            if (seen.has(candidate.id)) {
                return yield* new InvalidSelectionRequest({ message: `duplicate candidate id: ${candidate.id}` });
            }
            seen.add(candidate.id);
            if (candidate.source.id.trim().length === 0) {
                return yield* new InvalidSelectionRequest({ message: `candidate ${candidate.id} has no source id` });
            }
        }

        const repository = normalizeRepository(request.repository);
        const rules = new Set(task.rules);
        const redactPath = (path: string): string => {
            const out = redactCandidateText(path);
            for (const rule of out.rules) rules.add(rule);
            return out.text;
        };
        const files = request.files.map(redactPath);
        const candidates: PreparedCandidate[] = [];
        for (const candidate of request.candidates) {
            const redacted = redactCandidateText(candidate.excerpt);
            for (const rule of redacted.rules) rules.add(rule);
            const scope_files = candidate.scope.files.map(redactPath);
            const input_hash = yield* sha256Hex(canonicalJson({
                task: task.text,
                repository,
                files,
                candidate: {
                    id: candidate.id,
                    kind: candidate.kind,
                    source: candidate.source,
                    source_ts: candidate.source_ts,
                    scope: { repository: candidate.scope.repository, files: scope_files },
                    excerpt: redacted.text,
                    superseded_by: candidate.superseded_by ?? null,
                },
            }));
            candidates.push({ candidate, excerpt: redacted.text, scope_files, input_hash });
        }
        const as_of = request.as_of ?? null;
        const request_hash = yield* sha256Hex(canonicalJson({
            task: task.text,
            repository,
            files,
            as_of,
            candidates: candidates.map((c) => c.input_hash),
        }));
        return {
            task: task.text,
            repository,
            files,
            as_of,
            candidates,
            request_hash,
            redaction_rules: [...rules].sort(),
        };
    });

const timeOf = (iso: string | null | undefined): number | null => {
    if (!iso) return null;
    const ms = new Date(iso).getTime();
    return Number.isFinite(ms) ? ms : null;
};

export interface GuardResult {
    readonly eligible: readonly PreparedCandidate[];
    readonly exclusions: readonly Exclusion[];
}

/** Checks that need no judgment. A candidate with UNKNOWN repository passes
 *  (nothing proves it wrong) but keeps `scope.repository: null` in the packet. */
export function applyGuards(prepared: PreparedRequest, enabled = true): GuardResult {
    // `enabled: false` exists for ONE purpose: the ablation that asks what a
    // selector does WITHOUT the guards. No product path turns them off.
    if (!enabled) return { eligible: prepared.candidates, exclusions: [] };
    const eligible: PreparedCandidate[] = [];
    const exclusions: Exclusion[] = [];
    const asOf = timeOf(prepared.as_of);
    for (const item of prepared.candidates) {
        const { candidate } = item;
        const candidateRepo = candidate.scope.repository;
        if (candidateRepo !== null && normalizeRepository(candidateRepo) !== prepared.repository) {
            exclusions.push({ candidate_id: candidate.id, code: "wrong_repository", detail: candidateRepo });
            continue;
        }
        if (candidate.superseded_by) {
            exclusions.push({ candidate_id: candidate.id, code: "superseded", detail: candidate.superseded_by });
            continue;
        }
        const sourceTime = timeOf(candidate.source_ts);
        if (asOf !== null && sourceTime !== null && sourceTime > asOf) {
            exclusions.push({ candidate_id: candidate.id, code: "after_task_start", detail: candidate.source_ts ?? undefined });
            continue;
        }
        eligible.push(item);
    }
    return { eligible, exclusions };
}

export interface RankedCandidate {
    readonly item: PreparedCandidate;
    readonly reason_codes: readonly ReasonCode[];
    readonly scores: CandidateScores;
}

export interface BudgetResult {
    readonly items: readonly SelectedItem[];
    readonly exclusions: readonly Exclusion[];
    readonly context_chars: number;
}

/** Takes candidates in the method's order and fits them into the shared
 *  budget. The excerpt is an exact PREFIX of the redacted source text - cut,
 *  never paraphrased - so a reviewer can match it to the source. */
export function fitBudget(ranked: readonly RankedCandidate[]): BudgetResult {
    const items: SelectedItem[] = [];
    const exclusions: Exclusion[] = [];
    let total = 0;
    for (const entry of ranked) {
        const { candidate, excerpt, input_hash } = entry.item;
        const room = Math.min(CONTEXT_BUDGET.max_item_chars, CONTEXT_BUDGET.max_total_chars - total);
        if (items.length >= CONTEXT_BUDGET.max_items || room <= 0) {
            exclusions.push({ candidate_id: candidate.id, code: "over_budget" });
            continue;
        }
        const clipped = excerpt.slice(0, room);
        const reason_codes: ReasonCode[] = [...entry.reason_codes];
        if (candidate.scope.repository === null) reason_codes.push("scope_unknown");
        items.push({
            candidate_id: candidate.id,
            kind: candidate.kind,
            excerpt: clipped,
            excerpt_truncated: clipped.length < excerpt.length,
            source: candidate.source,
            source_ts: candidate.source_ts,
            scope: { repository: candidate.scope.repository, files: entry.item.scope_files },
            reason_codes,
            scores: entry.scores,
            input_hash,
        });
        total += clipped.length;
    }
    return { items, exclusions, context_chars: total };
}
