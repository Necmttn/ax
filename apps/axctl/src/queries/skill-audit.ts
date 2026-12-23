/**
 * Read-only skill audit evidence from the published DuckDB snapshot.
 *
 * Invocation and auto-load counts remain separate. The session count uses one
 * union of both channels, so one session observed through both counts once.
 */
import { Effect, Schema } from "effect";
import { NumberFromBigIntColumn, TimestampColumn } from "@ax/lib/duckdb/columns";
import { cacheRowsOrFail } from "@ax/lib/duckdb/query";
import type { SkillAuditReport, SkillAuditRow } from "../skills/audit-types.ts";

export interface SkillAuditInput {
    readonly days: number;
    readonly limit: number;
    readonly budgetBytes: number;
    readonly now?: Date;
}

export const SKILL_AUDIT_MAX_DAYS = 36_500;

/** Return a valid audit start date, or null for an invalid direct query input. */
export const skillAuditWindowStart = (now: Date, days: number): Date | null => {
    if (!Number.isFinite(now.getTime())) return null;
    if (!Number.isSafeInteger(days) || days <= 0 || days > SKILL_AUDIT_MAX_DAYS) return null;
    const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);
    return Number.isFinite(start.getTime()) ? start : null;
};

const AuditQueryRow = Schema.Struct({
    catalog_skills: NumberFromBigIntColumn,
    missing_bytes: NumberFromBigIntColumn,
    observed_skills: NumberFromBigIntColumn,
    candidate_skills: NumberFromBigIntColumn,
    skill_id: Schema.NullOr(Schema.String),
    skill_name: Schema.NullOr(Schema.String),
    skill_bytes: Schema.NullOr(NumberFromBigIntColumn),
    ingested_at: Schema.NullOr(TimestampColumn),
    invocations: Schema.NullOr(NumberFromBigIntColumn),
    loads: Schema.NullOr(NumberFromBigIntColumn),
    observed_sessions: Schema.NullOr(NumberFromBigIntColumn),
});

const SKILL_AUDIT_SQL = `
WITH real_skills AS (
    SELECT id, name, bytes, ingested_at
    FROM skill
    WHERE deleted_at IS NULL
      AND dir_path != '(synthetic)'
),
all_observations AS (
    SELECT
        i.out_id AS skill_id,
        'invocation' AS channel,
        i.session AS session_id,
        i.ts
    FROM invoked i

    UNION ALL

    SELECT
        l.out_id AS skill_id,
        'load' AS channel,
        l.in_id AS session_id,
        l.ts
    FROM loaded l
),
window_observations AS (
    SELECT skill_id, channel, session_id
    FROM all_observations
    WHERE ts >= CAST(? AS TIMESTAMP)
      AND ts <= CAST(? AS TIMESTAMP)
),
evidence AS (
    SELECT
        skill_id,
        COUNT(*) FILTER (WHERE channel = 'invocation') AS invocations,
        COUNT(*) FILTER (WHERE channel = 'load') AS loads,
        COUNT(DISTINCT session_id) AS observed_sessions
    FROM window_observations
    GROUP BY skill_id
),
skill_evidence AS (
    SELECT
        s.id,
        s.name,
        s.bytes,
        s.ingested_at,
        COALESCE(e.invocations, 0) AS invocations,
        COALESCE(e.loads, 0) AS loads,
        COALESCE(e.observed_sessions, 0) AS observed_sessions
    FROM real_skills s
    LEFT JOIN evidence e ON e.skill_id = s.id
),
candidates AS (
    SELECT *
    FROM skill_evidence
    WHERE bytes > ?
      AND invocations + loads > 0
),
summary AS (
    SELECT
        COUNT(*) AS catalog_skills,
        COUNT(*) FILTER (WHERE bytes IS NULL) AS missing_bytes,
        COUNT(*) FILTER (WHERE invocations + loads > 0) AS observed_skills,
        (SELECT COUNT(*) FROM candidates) AS candidate_skills
    FROM skill_evidence
),
limited_candidates AS (
    SELECT *
    FROM candidates
    ORDER BY observed_sessions DESC, bytes DESC, id ASC
    LIMIT CAST(? AS BIGINT)
)
SELECT
    summary.catalog_skills,
    summary.missing_bytes,
    summary.observed_skills,
    summary.candidate_skills,
    limited_candidates.id AS skill_id,
    limited_candidates.name AS skill_name,
    limited_candidates.bytes AS skill_bytes,
    limited_candidates.ingested_at,
    limited_candidates.invocations,
    limited_candidates.loads,
    limited_candidates.observed_sessions
FROM summary
LEFT JOIN limited_candidates ON TRUE
ORDER BY
    limited_candidates.observed_sessions DESC,
    limited_candidates.bytes DESC,
    limited_candidates.id ASC;
`;

export const fetchSkillAudit = Effect.fn("queries.fetchSkillAudit")(
    function* (input: SkillAuditInput) {
        const now = input.now ?? new Date();
        const windowStart = skillAuditWindowStart(now, input.days);
        if (windowStart === null) {
            return yield* Effect.die(
                new RangeError(
                    `skill audit days must be an integer from 1 to ${SKILL_AUDIT_MAX_DAYS}, and now must be valid`,
                ),
            );
        }
        const limit = Math.max(0, Math.floor(input.limit));

        const queryRows = yield* cacheRowsOrFail(
            AuditQueryRow,
            {
                sql: SKILL_AUDIT_SQL,
                params: [windowStart, now, input.budgetBytes, limit],
            },
        );

        const summary = queryRows[0];
        if (summary === undefined) {
            return yield* Effect.die(
                new Error("skill audit query returned no summary row"),
            );
        }
        const rows: SkillAuditRow[] = [];
        for (const row of queryRows) {
            if (row.skill_id === null || row.skill_name === null) continue;
            rows.push({
                id: row.skill_id,
                name: row.skill_name,
                bytes: row.skill_bytes,
                ingestedAt: row.ingested_at?.toISOString() ?? null,
                invocations: row.invocations ?? 0,
                loads: row.loads ?? 0,
                observedSessions: row.observed_sessions ?? 0,
            });
        }

        return {
            schemaVersion: 1,
            generatedAt: now.toISOString(),
            windowStart: windowStart.toISOString(),
            windowDays: input.days,
            budgetBytes: input.budgetBytes,
            catalogSkills: summary.catalog_skills,
            missingBytes: summary.missing_bytes,
            observedSkills: summary.observed_skills,
            candidateSkills: summary.candidate_skills,
            rows,
        } satisfies SkillAuditReport;
    },
);
