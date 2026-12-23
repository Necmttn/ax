// ============================================================================
// Memory selection POC - shared contract.
//
// Question: given a task, a repository, optional files and 10-20 locally
// retrieved candidates, can a second selection stage return up to three
// source-backed memory items, or none? Three methods (`existing`, `baseline`,
// `jev`) read the SAME request under the SAME context budget, so a difference
// in the packet is a difference in selection and nothing else.
//
// EXPERIMENT. Nothing here writes the cache or the judgment sidecar, and no
// hook consumes it. Plan: docs/superpowers/plans/2026-09-18-jev-memory-selection-poc.md
// ============================================================================
import { Schema } from "effect";

export const CANDIDATE_KINDS = ["correction", "commit", "prior_session", "note"] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

/** Where a candidate came from. `table` + `id` resolve in the ax graph
 *  (`ax sessions show <id>`, `git show <sha>`); fixtures use `fixture`. */
export const SourceRefSchema = Schema.Struct({
    table: Schema.String,
    id: Schema.String,
    session_id: Schema.optional(Schema.NullOr(Schema.String)),
    sha: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SourceRef = typeof SourceRefSchema.Type;

/** The scope a candidate was recorded under. `repository: null` means the
 *  scope is UNKNOWN - it stays unknown, no method may upgrade it. */
export const CandidateScopeSchema = Schema.Struct({
    repository: Schema.NullOr(Schema.String),
    files: Schema.Array(Schema.String),
});
export type CandidateScope = typeof CandidateScopeSchema.Type;

export const MemoryCandidateSchema = Schema.Struct({
    id: Schema.String,
    kind: Schema.Literals(CANDIDATE_KINDS),
    source: SourceRefSchema,
    /** ISO-8601 time of the source record, or null when the source has none. */
    source_ts: Schema.NullOr(Schema.String),
    scope: CandidateScopeSchema,
    /** Exact source excerpt. Code copies it; no model rewrites it. */
    excerpt: Schema.String,
    /** Explicit replacement link: the id of the candidate/record that
     *  supersedes this one. Checked in code, never inferred by a model. */
    superseded_by: Schema.optional(Schema.NullOr(Schema.String)),
    /** `prior_session` only: the retrieval side's `isHighSignalSession`
     *  verdict, carried so the `existing` method can replay today's predicate. */
    high_signal: Schema.optional(Schema.Boolean),
});
export type MemoryCandidate = typeof MemoryCandidateSchema.Type;

export const MIN_CANDIDATES = 10;
export const MAX_CANDIDATES = 20;

export const SelectionRequestSchema = Schema.Struct({
    task: Schema.String,
    repository: Schema.String,
    files: Schema.Array(Schema.String),
    /** Only evidence that existed before the task began may be used. */
    as_of: Schema.optional(Schema.NullOr(Schema.String)),
    candidates: Schema.Array(MemoryCandidateSchema),
});
export type SelectionRequest = typeof SelectionRequestSchema.Type;

export const SELECTION_METHODS = ["existing", "baseline", "jev"] as const;
export type SelectionMethod = (typeof SELECTION_METHODS)[number];

/** Closed set: why an item was selected. Code renders the packet from these;
 *  no model writes an explanation. */
export type ReasonCode =
    | "existing_signal_order"
    | "lexical_overlap"
    | "jev_relevant"
    | "jev_actionable"
    | "jev_scope_compatible"
    | "scope_unknown";

/** Closed set: why a candidate was excluded before or after scoring. */
export type ExclusionCode =
    | "wrong_repository"
    | "superseded"
    | "after_task_start"
    | "below_threshold"
    | "not_actionable"
    | "scope_incompatible"
    | "unresolved_conflict"
    | "unscored_api_failure"
    | "over_budget"
    | "existing_no_inject"
    | "existing_not_file_scoped";

export interface CandidateScores {
    /** `baseline`: token-overlap ratio 0..1. */
    readonly lexical?: number;
    /** `jev`: Score position 0..3. The ONLY rank key for the jev method. */
    readonly relevance?: number;
    readonly actionable?: number;
    readonly scope_compatible?: number;
    readonly unresolved_conflict?: number;
    /** Recorded for inspection. NEVER a rank key and NEVER a correctness label. */
    readonly relevance_confidence?: number;
}

export interface SelectedItem {
    readonly candidate_id: string;
    readonly kind: CandidateKind;
    /** Byte-identical prefix of the (redacted) source excerpt. */
    readonly excerpt: string;
    readonly excerpt_truncated: boolean;
    readonly source: SourceRef;
    readonly source_ts: string | null;
    readonly scope: CandidateScope;
    readonly reason_codes: readonly ReasonCode[];
    readonly scores: CandidateScores;
    readonly input_hash: string;
}

export interface Exclusion {
    readonly candidate_id: string;
    readonly code: ExclusionCode;
    readonly detail?: string | undefined;
    /** `jev` only: the answers that led to the exclusion, kept for inspection. */
    readonly scores?: CandidateScores | undefined;
}

export interface JevCallRecord {
    readonly candidate_id: string;
    readonly input_hash: string;
    readonly ok: boolean;
    readonly latency_ms: number;
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly model_answered: string | null;
    readonly error: string | null;
}

export type PacketStatus = "ok" | "empty" | "jev_unavailable" | "jev_partial";

export interface SelectionAudit {
    readonly request_hash: string;
    readonly candidate_hashes: Readonly<Record<string, string>>;
    readonly redaction_rules: readonly string[];
    readonly budget: { readonly max_items: number; readonly max_item_chars: number; readonly max_total_chars: number };
    readonly question_version: string | null;
    readonly model_requested: string | null;
    readonly models_answered: readonly string[];
    readonly usage: { readonly input_tokens: number; readonly output_tokens: number; readonly calls: number; readonly failed_calls: number };
    readonly latency_ms: number;
    readonly calls: readonly JevCallRecord[];
}

export interface MemoryPacket {
    readonly method: SelectionMethod;
    /** false ONLY in the evaluation ablation; every product path runs guarded. */
    readonly guards: boolean;
    readonly status: PacketStatus;
    readonly task: string;
    readonly repository: string;
    readonly files: readonly string[];
    readonly as_of: string | null;
    readonly items: readonly SelectedItem[];
    readonly exclusions: readonly Exclusion[];
    readonly context_chars: number;
    readonly audit: SelectionAudit;
}

export class InvalidSelectionRequest extends Schema.TaggedErrorClass<InvalidSelectionRequest>(
    "InvalidSelectionRequest",
)("InvalidSelectionRequest", {
    message: Schema.String,
}) {}
