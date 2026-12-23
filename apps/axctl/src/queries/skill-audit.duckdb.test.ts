import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { publishCacheFixture, readFixture, runWithPlatform } from "@ax/lib/testing/cache-fixture";
import { duckdbTestSetup } from "@ax/lib/testing/duckdb-dylib";
import {
    fetchSkillAudit,
    SKILL_AUDIT_MAX_DAYS,
    skillAuditWindowStart,
} from "./skill-audit.ts";

const { dylibPath, dtest, tempDir } = await duckdbTestSetup("skill audit", { requireFts: true });

const NOW = new Date("2026-09-06T12:00:00.000Z");
const WINDOW_START = new Date("2026-08-07T12:00:00.000Z");
const OLD = new Date("2026-08-07T11:59:59.999Z");
const FUTURE = new Date("2026-09-06T12:00:00.001Z");
const INGESTED_AT = new Date("2026-09-01T08:30:00.000Z");

const skill = (
    id: string,
    name: string,
    bytes: number | null,
    options: { readonly synthetic?: boolean; readonly deleted?: boolean } = {},
) => ({
    id,
    name,
    scope: "user",
    dir_path: options.synthetic ? "(synthetic)" : `/fixture/${id}`,
    content_hash: `hash:${id}`,
    bytes,
    deleted_at: options.deleted ? new Date("2026-09-01T00:00:00.000Z") : null,
});

const invoked = (id: string, outId: string, session: string | null, ts: Date) => ({
    id,
    in_id: `turn:${id}`,
    out_id: outId,
    session,
    ts,
    turn_has_error: false,
    was_corrected: false,
});

const loaded = (id: string, outId: string, session: string, ts: Date) => ({
    id,
    in_id: session,
    out_id: outId,
    ts,
    source: "frontmatter",
});

describe("skillAuditWindowStart", () => {
    test("accepts the maximum and rejects invalid days or dates", () => {
        expect(skillAuditWindowStart(NOW, SKILL_AUDIT_MAX_DAYS)).toBeInstanceOf(Date);
        expect(skillAuditWindowStart(NOW, SKILL_AUDIT_MAX_DAYS + 1)).toBeNull();
        expect(skillAuditWindowStart(NOW, 1.5)).toBeNull();
        expect(skillAuditWindowStart(new Date(Number.NaN), 30)).toBeNull();
    });
});

describe("fetchSkillAudit over a published snapshot", () => {
    dtest("propagates an unavailable snapshot instead of reporting an empty catalog", async () => {
        const missingSnapshot = `${tempDir("skill-audit-missing")}/missing.duckdb`;
        const layer = readFixture(missingSnapshot, dylibPath);
        const outcome = await Effect.runPromise(
            Effect.result(
                fetchSkillAudit({ days: 30, limit: 20, budgetBytes: 6_000, now: NOW }).pipe(
                    Effect.provide(layer),
                ),
            ),
        );

        expect(outcome._tag).toBe("Failure");
        if (outcome._tag === "Failure") {
            expect(outcome.failure._tag).toBe("CacheUnavailableError");
        }
    });

    dtest("counts, windows, ranks, and limits exact skill identities", async () => {
        const dir = tempDir("skill-audit");
        const fixture = await runWithPlatform(
            publishCacheFixture(dir, dylibPath, (write) =>
                Effect.gen(function* () {
                    // The current DDL still has a legacy name-only unique index.
                    // Remove it so this fixture can prove that the query preserves ids.
                    yield* write.exec("DROP INDEX skill_name_uq");

                    yield* write.putMany("skill", [
                        skill("skill:a", "same-name", 9_000),
                        skill("skill:b", "same-name", 12_000),
                        skill("skill:c", "tie", 9_000),
                        skill("skill:d", "lower-bytes", 7_000),
                        skill("skill:missing", "missing-size", null),
                        skill("skill:within", "within-budget", 6_000),
                        skill("skill:unobserved", "unobserved", 20_000),
                        skill("skill:deleted", "deleted", 30_000, { deleted: true }),
                        skill("skill:tool", "codex:exec", 40_000, { synthetic: true }),
                    ]);
                    yield* write.exec("UPDATE skill SET ingested_at = ?", [INGESTED_AT]);

                    yield* write.putMany("invoked", [
                        invoked("a-1", "skill:a", "session:shared-a", WINDOW_START),
                        invoked("a-2", "skill:a", "session:shared-a", NOW),
                        invoked("a-old", "skill:a", "session:a-old", OLD),
                        invoked("b-1", "skill:b", "session:shared-b", NOW),
                        invoked("b-old", "skill:b", "session:b-old", OLD),
                        invoked("c-1", "skill:c", "session:c", NOW),
                        invoked("d-1", "skill:d", "session:d", NOW),
                        invoked("d-unknown-session", "skill:d", null, NOW),
                        invoked("within-1", "skill:within", "session:within", NOW),
                        invoked("deleted-1", "skill:deleted", "session:deleted", NOW),
                        invoked("tool-1", "skill:tool", "session:tool", NOW),
                    ]);

                    yield* write.putMany("loaded", [
                        loaded("a-1", "skill:a", "session:shared-a", NOW),
                        loaded("b-1", "skill:b", "session:shared-b", NOW),
                        loaded("b-2", "skill:b", "session:b-second", NOW),
                        loaded("b-future", "skill:b", "session:b-future", FUTURE),
                        loaded("missing-1", "skill:missing", "session:missing", NOW),
                    ]);
                }),
            ),
        );
        const layer = readFixture(fixture.snapshotPath, dylibPath);

        const full = await Effect.runPromise(
            fetchSkillAudit({ days: 30, limit: 20, budgetBytes: 6_000, now: NOW }).pipe(
                Effect.provide(layer),
            ),
        );

        expect(full).toMatchObject({
            schemaVersion: 1,
            generatedAt: NOW.toISOString(),
            windowStart: WINDOW_START.toISOString(),
            windowDays: 30,
            budgetBytes: 6_000,
            catalogSkills: 7,
            missingBytes: 1,
            observedSkills: 6,
            candidateSkills: 4,
        });
        expect(full.rows.map((row) => row.id)).toEqual([
            "skill:b",
            "skill:a",
            "skill:c",
            "skill:d",
        ]);

        expect(full.rows[0]).toEqual({
            id: "skill:b",
            name: "same-name",
            bytes: 12_000,
            ingestedAt: INGESTED_AT.toISOString(),
            invocations: 1,
            loads: 2,
            observedSessions: 2,
        });
        expect(full.rows[1]).toMatchObject({
            id: "skill:a",
            name: "same-name",
            invocations: 2,
            loads: 1,
            observedSessions: 1,
        });
        expect(full.rows.find((row) => row.id === "skill:d")).toMatchObject({
            invocations: 2,
            loads: 0,
            observedSessions: 1,
        });
        expect(full.rows.filter((row) => row.name === "same-name").map((row) => row.id)).toEqual([
            "skill:b",
            "skill:a",
        ]);

        const limited = await Effect.runPromise(
            fetchSkillAudit({ days: 30, limit: 2, budgetBytes: 6_000, now: NOW }).pipe(
                Effect.provide(layer),
            ),
        );
        expect(limited.candidateSkills).toBe(4);
        expect(limited.rows.map((row) => row.id)).toEqual(["skill:b", "skill:a"]);
    });
});
