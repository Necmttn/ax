// ============================================================================
// Memory selection POC - the Jev method.
//
// Code keeps the workflow: guards, thresholds, rank, budget and rendering. Jev
// supplies four narrow judgments per (task, candidate) pair - one bounded
// request per candidate, so every answer maps to exactly one candidate id and
// one input hash. Jev writes no text and picks no winner.
//
// Two rules that are easy to break later:
//   - RANK BY RELEVANCE SCORE. `confidence` describes the answer distribution;
//     it is not relevance and it is not a correctness label.
//   - A FAILED CALL NEVER FALLS BACK to another method. A candidate that was
//     not scored is not selected, and the packet says so.
// ============================================================================
import { Effect } from "effect";
import { JEV_MODEL, JevClient, type JevQuestion, type JevRequest } from "./jev-client.ts";
import type { CandidateScores, Exclusion, JevCallRecord, MemoryPacket, ReasonCode } from "./model.ts";
import { applyGuards, type PreparedCandidate, type PreparedRequest, type RankedCandidate, sha256Hex, canonicalJson } from "./prepare.ts";
import { baseAudit, buildPacket } from "./select-local.ts";

/** Bump on ANY wording change: recorded answers are only comparable within
 *  one question version. */
export const QUESTION_VERSION = "memsel-q1";

export const JEV_QUESTIONS: Readonly<Record<"relevance" | "actionable" | "scope_compatible" | "unresolved_conflict", JevQuestion>> = {
    relevance: {
        type: "score",
        instructions: "How much does `candidate_memory.excerpt` bear on how to perform `current_task.description`?",
        criteria: [
            "Unrelated: the memory is about a different subject than the task, even when some words match.",
            "Same general area as the task, but it says nothing that changes how to perform this task.",
            "About the part of the system that the task changes, with guidance that could apply to this task.",
            "Directly applies: it states a constraint, a past mistake, or a decision that a person who performs this task must know.",
        ],
    },
    actionable: {
        type: "noul",
        instructions: "Would a developer who reads `candidate_memory.excerpt` perform `current_task.description` differently because of it?",
        criteria: {
            true: "The memory states a specific constraint, correction, failure cause, or decision that changes a concrete step of this task.",
            false: "The memory is background, a status report, praise, or guidance about other work.",
        },
    },
    scope_compatible: {
        type: "noul",
        instructions: "Does the guidance in `candidate_memory.excerpt` apply to the repository, files and technology of `current_task`?",
        criteria: {
            true: "The memory was recorded for the same repository or component, or it is a general rule of this codebase that covers the task.",
            false: "The memory is about another repository, another product, a component the task does not touch, or a technology the task does not use.",
        },
    },
    unresolved_conflict: {
        type: "noul",
        instructions: "Is the guidance in `candidate_memory.excerpt` obsolete, replaced, reverted, or contradicted, according to the excerpt itself or to `current_task.description`?",
        criteria: {
            true: "The excerpt or the task says that this guidance was replaced, removed, reverted, or no longer holds.",
            false: "Nothing in the excerpt or the task puts this guidance in doubt.",
        },
    },
};

/** Fixed on the development split BEFORE the evaluation split is scored. */
export const JEV_POLICY = {
    min_relevance: 1.5,
    min_actionable: 0.5,
    min_scope: 0.5,
    max_conflict: 0.5,
} as const;

export const JEV_CONCURRENCY = 8;

export function buildJevRequest(prepared: PreparedRequest, item: PreparedCandidate): JevRequest {
    return {
        model: JEV_MODEL,
        state: {
            current_task: {
                description: prepared.task,
                repository: prepared.repository,
                files: prepared.files,
            },
            candidate_memory: {
                kind: item.candidate.kind,
                recorded_at: item.candidate.source_ts ?? "unknown",
                recorded_for_repository: item.candidate.scope.repository ?? "unknown",
                recorded_for_files: item.scope_files,
                // Redacted text only - the raw excerpt never reaches this function's output.
                excerpt: item.excerpt,
            },
        },
        questions: JEV_QUESTIONS,
    };
}

interface Scored {
    readonly item: PreparedCandidate;
    readonly scores: CandidateScores | null;
    readonly call: JevCallRecord;
}

export const selectJev = (prepared: PreparedRequest, guards = true): Effect.Effect<MemoryPacket, never, JevClient> =>
    Effect.gen(function* () {
        const client = yield* JevClient;
        const started = performance.now();
        const guarded = applyGuards(prepared, guards);

        const scoreOne = (item: PreparedCandidate): Effect.Effect<Scored> =>
            Effect.gen(function* () {
                const request = buildJevRequest(prepared, item);
                const callStarted = performance.now();
                const outcome = yield* client.evaluate(request).pipe(Effect.result);
                const latency_ms = performance.now() - callStarted;
                const record = (ok: boolean, extra: Partial<JevCallRecord>): JevCallRecord => ({
                    candidate_id: item.candidate.id,
                    input_hash: item.input_hash,
                    ok,
                    latency_ms,
                    input_tokens: 0,
                    output_tokens: 0,
                    model_answered: null,
                    error: null,
                    ...extra,
                });
                if (outcome._tag === "Failure") {
                    const error = outcome.failure;
                    return { item, scores: null, call: record(false, { error: `${error.kind}: ${error.message}` }) };
                }
                const { answers, usage, model } = outcome.success;
                const relevance = answers.relevance;
                const actionable = answers.actionable;
                const scope = answers.scope_compatible;
                const conflict = answers.unresolved_conflict;
                if (relevance?.type !== "score" || actionable?.type !== "noul" || scope?.type !== "noul" || conflict?.type !== "noul") {
                    return {
                        item,
                        scores: null,
                        call: record(false, { model_answered: model, error: "decode: an expected answer is missing or has the wrong type" }),
                    };
                }
                return {
                    item,
                    scores: {
                        relevance: relevance.score,
                        relevance_confidence: relevance.confidence,
                        actionable: actionable.noul,
                        scope_compatible: scope.noul,
                        unresolved_conflict: conflict.noul,
                    },
                    call: record(true, {
                        input_tokens: usage.input_tokens,
                        output_tokens: usage.output_tokens,
                        model_answered: model,
                    }),
                };
            });

        const scored = yield* Effect.forEach(guarded.eligible, scoreOne, { concurrency: JEV_CONCURRENCY });

        const exclusions: Exclusion[] = [...guarded.exclusions];
        const passed: RankedCandidate[] = [];
        for (const entry of scored) {
            const id = entry.item.candidate.id;
            const s = entry.scores;
            if (s === null) {
                exclusions.push({ candidate_id: id, code: "unscored_api_failure", detail: entry.call.error ?? undefined });
            } else if ((s.unresolved_conflict ?? 1) >= JEV_POLICY.max_conflict) {
                exclusions.push({ candidate_id: id, code: "unresolved_conflict", scores: s });
            } else if ((s.scope_compatible ?? 0) < JEV_POLICY.min_scope) {
                exclusions.push({ candidate_id: id, code: "scope_incompatible", scores: s });
            } else if ((s.relevance ?? 0) < JEV_POLICY.min_relevance) {
                exclusions.push({ candidate_id: id, code: "below_threshold", scores: s });
            } else if ((s.actionable ?? 0) < JEV_POLICY.min_actionable) {
                exclusions.push({ candidate_id: id, code: "not_actionable", scores: s });
            } else {
                const reason_codes: ReasonCode[] = ["jev_relevant", "jev_actionable", "jev_scope_compatible"];
                passed.push({ item: entry.item, reason_codes, scores: s });
            }
        }
        passed.sort((a, b) =>
            (b.scores.relevance ?? 0) - (a.scores.relevance ?? 0)
            || (b.scores.actionable ?? 0) - (a.scores.actionable ?? 0)
            || a.item.candidate.id.localeCompare(b.item.candidate.id));

        const calls = scored.map((entry) => entry.call);
        const failed = calls.filter((call) => !call.ok).length;
        const questions_hash = yield* sha256Hex(canonicalJson(JEV_QUESTIONS));
        const audit = {
            ...baseAudit(prepared, performance.now() - started),
            question_version: `${QUESTION_VERSION}:${questions_hash.slice(0, 12)}`,
            model_requested: JEV_MODEL,
            models_answered: [...new Set(calls.flatMap((call) => (call.model_answered ? [call.model_answered] : [])))].sort(),
            usage: {
                input_tokens: calls.reduce((sum, call) => sum + call.input_tokens, 0),
                output_tokens: calls.reduce((sum, call) => sum + call.output_tokens, 0),
                calls: calls.length,
                failed_calls: failed,
            },
            calls,
        };
        const status: MemoryPacket["status"] | undefined =
            calls.length > 0 && failed === calls.length ? "jev_unavailable"
                : failed > 0 ? "jev_partial"
                : undefined;
        // All calls failed: the packet is EMPTY. A partial failure keeps the
        // scored selections and names the unscored candidates.
        return buildPacket({
            method: "jev",
            guards,
            prepared,
            ranked: status === "jev_unavailable" ? [] : passed,
            exclusions,
            audit,
            status,
        });
    });
