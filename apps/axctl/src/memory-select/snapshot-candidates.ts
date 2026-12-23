// ============================================================================
// Memory selection POC - candidate retrieval from the PUBLISHED snapshot.
//
// Reuses the File Evidence retrieval primitives the file-context hook already
// runs (file-targeted corrections, recent commits, prior sessions). No new
// SQL over transcripts, no ingest change, read-only through `CacheRead`.
// The selection stage can only pick what retrieval hands it, so retrieval
// coverage is a SEPARATE question from selection quality.
// ============================================================================
import { Effect, Schema } from "effect";
import { CacheRead, type CacheReadError } from "@ax/lib/duckdb/seam";
import {
    loadFileTargetedCorrections,
    loadPriorFileSessions,
    loadRecentCommitsForFile,
    resolveFiles,
} from "../context/file-evidence.ts";
import { extractFileContextSignals } from "../context/file-evidence-rank.ts";
import { filterSuppressed, isHighSignalSession } from "../hooks/file-context-hook.ts";
import { MAX_CANDIDATES, type MemoryCandidate, type SelectionRequest } from "./model.ts";
import { normalizeRepository } from "./prepare.ts";

const LIMITS = { corrections: 8, commits: 6, sessions: 6 } as const;

export interface SnapshotCandidateInput {
    readonly task: string;
    readonly repository: string;
    readonly files: readonly string[];
    readonly as_of?: string | null;
}

export interface SnapshotCandidateResult {
    readonly request: SelectionRequest;
    /** Files that resolved in the graph AND belong (or may belong) to the repository. */
    readonly resolved_files: readonly string[];
    /** Files that resolved only in ANOTHER repository - dropped at retrieval. */
    readonly foreign_files: readonly string[];
}

export const buildSnapshotCandidates = (
    input: SnapshotCandidateInput,
): Effect.Effect<SnapshotCandidateResult, CacheReadError, CacheRead> =>
    Effect.gen(function* () {
        const read = yield* CacheRead;
        const wanted = normalizeRepository(input.repository);
        const signals = extractFileContextSignals(input.task, filterSuppressed(input.files));
        const rows = yield* resolveFiles(signals.paths, { fuzzyFallback: false });

        const repositoryIds = Array.from(new Set(rows.flatMap((row) => (row.repository ? [row.repository] : []))));
        const remotes = repositoryIds.length === 0 ? [] : yield* read.rows(Schema.Struct({
            id: Schema.String,
            remote_url: Schema.NullOr(Schema.String),
        }), `
            SELECT id, remote_url
            FROM repository
            WHERE id IN (${repositoryIds.map(() => "?").join(", ")})
        `, repositoryIds);
        const remoteById = new Map(remotes.map((row) => [row.id, row.remote_url ? normalizeRepository(row.remote_url) : null]));

        // A path can exist in several repositories. Keep the rows that match the
        // asked repository, and the rows whose repository is unknown.
        const kept = rows.filter((row) => {
            const remote = row.repository ? remoteById.get(row.repository) ?? null : null;
            return remote === null || remote === wanted;
        });
        const allKnown = kept.length > 0 && kept.every((row) => row.repository && remoteById.get(row.repository) === wanted);
        const scope = {
            repository: allKnown ? wanted : null,
            files: Array.from(new Set(kept.map((row) => row.path))),
        };
        const foreign_files = Array.from(new Set(rows.filter((row) => !kept.includes(row)).map((row) => row.path)));

        const fileIds = kept.map((row) => row.id);
        const [corrections, commits, sessions] = fileIds.length === 0
            ? [[], [], []] as const
            : yield* Effect.all([
                loadFileTargetedCorrections(fileIds, LIMITS.corrections),
                loadRecentCommitsForFile(fileIds, LIMITS.commits),
                loadPriorFileSessions(fileIds, LIMITS.sessions),
            ], { concurrency: "unbounded" });

        const candidates: MemoryCandidate[] = [
            ...corrections.map((c): MemoryCandidate => ({
                id: `correction:${c.turn_id}`,
                kind: "correction",
                source: { table: "turn", id: c.turn_id, session_id: c.session_id },
                source_ts: c.ts,
                scope,
                excerpt: c.text,
            })),
            ...commits.filter((c) => (c.message ?? "").trim().length > 0).map((c): MemoryCandidate => ({
                id: `commit:${c.commit_id}`,
                kind: "commit",
                source: { table: "commit", id: c.commit_id, sha: c.sha },
                source_ts: c.ts,
                scope,
                excerpt: (c.message ?? "").trim(),
            })),
            ...sessions.filter((s) => (s.title ?? "").trim().length > 0).map((s): MemoryCandidate => ({
                id: `session:${s.session}`,
                kind: "prior_session",
                source: { table: "session", id: s.session, session_id: s.session },
                source_ts: s.last_seen,
                scope,
                excerpt: (s.title ?? "").trim(),
                high_signal: isHighSignalSession(s),
            })),
        ].slice(0, MAX_CANDIDATES);

        return {
            request: {
                task: input.task,
                repository: input.repository,
                files: [...input.files],
                as_of: input.as_of ?? null,
                candidates,
            },
            resolved_files: scope.files,
            foreign_files,
        };
    });
