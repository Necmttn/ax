/**
 * Run after final F03 is present:
 *   bun /tmp/ax-improvement-cycle-check.ts
 * Optional first argument selects another integrated checkout.
 * Only synthetic data and temporary stores are used. No CLI or user data is read.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const checkout = process.argv[2] ?? "/Users/necmttn/Projects/ax/.claude/worktrees/1132-chore";
const dylib = "/Users/necmttn/Projects/ax/dist/duckdb/libduckdb.dylib";
if (!existsSync(join(checkout, "apps/axctl/src/improve/measurement.ts"))) {
    console.error("SETUP REQUIRED: integrate final F03 into the selected checkout, then rerun this command.");
    process.exit(2);
}
const req = createRequire(join(checkout, "apps/axctl/package.json"));
const { Effect, Layer, Schema } = await import(req.resolve("effect"));
const { BunFileSystem, BunPath } = await import(req.resolve("@effect/platform-bun"));
const load = (path: string) => import(join(checkout, path));
const { Judgment, JudgmentLayer, TextColumn } = await load("packages/lib/src/sqlite/index.ts");
const { CacheReadLayer, withCacheWrite } = await load("packages/lib/src/duckdb/seam.ts");
const { withIngestLock } = await load("packages/lib/src/ingest-lock.ts");
const { acceptProposal, setVerdict } = await load("apps/axctl/src/improve/actions.ts");
const { lintFiles } = await load("apps/axctl/src/improve/lint.ts");
const { findStoredProposal } = await load("apps/axctl/src/improve/judgment-proposals.ts");
const { listVerdicts } = await load("apps/axctl/src/improve/verdicts.ts");
const { deriveOpportunities } = await load("apps/axctl/src/ingest/derive-opportunities.ts");
const { deriveCheckpoints } = await load("apps/axctl/src/ingest/derive-checkpoints.ts");
const cacheDdl = readFileSync(join(checkout, "packages/schema/src/schema.duckdb.sql"), "utf8");
const sidecarDdl = readFileSync(join(checkout, "packages/schema/src/schema.sidecar.sql"), "utf8");
const root = mkdtempSync(join(tmpdir(), "ax-improvement-cycle-"));
const previousAuto = process.env.AX_NO_AUTO_INGEST;
process.env.AX_NO_AUTO_INGEST = "1";
const snapshotPath = join(root, "snapshot.duckdb");
const lockPath = join(root, "ingest.lock");
const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer);
const sig = "synthetic_cycle";

try {
    await Effect.runPromise(Effect.gen(function* () {
        const judgment = yield* Judgment;
        const seededAt = new Date();
        yield* judgment.put("proposal", {
            id: "synthetic-proposal", form: "guidance", title: "Synthetic verification guidance",
            hypothesis: "Read the test result before reporting completion.", dedupe_sig: sig,
            frequency: 1, confidence: "high", status: "open", origin: "agent",
            hypothesis_template: null, evidence_query: null, reject_reason: null,
            baseline: JSON.stringify({ frequency: 1 }), created_at: seededAt, updated_at: seededAt,
        });
        yield* judgment.put("guidance_proposal", {
            id: "synthetic-guidance", proposal: "synthetic-proposal", file_target: "AGENTS.md",
            section: "verification", suggested_text: "Read the test result before reporting completion.",
        });

        const accepted = yield* acceptProposal({ sigOrId: sig, taskDir: join(root, "tasks") });
        assert.equal(accepted.status, "ok");
        assert.ok(accepted.task_path && existsSync(accepted.task_path));
        const brief = readFileSync(accepted.task_path, "utf8");
        const marker = brief.match(new RegExp(`<!--ax:${sig}-->[\\s\\S]*?<!--/ax:${sig}-->`));
        assert.ok(marker, "the real task brief supplies its guidance marker");
        const artifact = join(root, "AGENTS.md");
        writeFileSync(artifact, `# Synthetic guidance\n\n${marker[0]}\n`);
        const reconciled = yield* lintFiles({ roots: [root] });
        assert.equal(reconciled.reconciled.length, 1);
        const stored = yield* findStoredProposal(sig);
        assert.equal(stored?.experiment?.status, "scaffolded");
        assert.equal(stored?.experiment?.artifact_path, artifact);
        assert.ok(stored?.experiment?.scaffolded_at);
        const installedMs = stored.experiment.scaffolded_at.getTime();
        const at = (seconds: number) => new Date(installedMs + seconds * 1000);
        console.log("PASS proposal -> task brief -> real marker -> lint reconciliation");

        const publish = (includeCorrection: boolean) => withIngestLock({
            lockPath, command: "synthetic-improvement-cycle", staleMs: 60_000,
            onBusy: () => Effect.die("unexpected temporary-store lock contention"),
        }, withCacheWrite({
            livePath: join(root, "live.duckdb"), lockPath, snapshotPath,
            schemaSql: cacheDdl, assetPath: dylib,
        }, (write: any) => Effect.gen(function* () {
            yield* write.putMany("session", [1, 2, 3].map((n) => ({
                id: `synthetic-session-${n}`, source: "claude", started_at: at(n), ended_at: at(n + 1),
            })));
            if (includeCorrection) {
                yield* write.put("friction_event", {
                    id: "synthetic-correction", session: "synthetic-session-1", kind: "correction",
                    text: "Synthetic verification reminder.", ts: at(2),
                });
            }
            return yield* deriveOpportunities(write);
        })));
        const measure = (force = false) => deriveCheckpoints({ now: at(10), force }).pipe(
            Effect.provide(CacheReadLayer({ snapshotPath, assetPath: dylib })),
        );
        const current = () => listVerdicts().pipe(Effect.map((rows: any[]) => rows.find((row) => row.dedupe_sig === sig)));

        assert.equal((yield* publish(false))._tag, "completed");
        yield* measure();
        const empty = yield* current();
        assert.equal(empty?.latest_checkpoint?.suggested, null);
        assert.equal(empty?.latest_checkpoint?.measured?.measurement_status, "insufficient_data");
        assert.equal(empty?.latest_checkpoint?.measured?.reason, "no_opportunities");
        console.log("PASS zero evidence -> published cache -> insufficient data current verdict");

        // Synthetic file activity occurs after the correction. This tests the
        // existing guidance activity detector, not causal quality improvement.
        utimesSync(artifact, at(5), at(5));
        const secondPublish = yield* publish(true);
        console.log("Second publication", secondPublish);
        assert.equal(secondPublish._tag, "completed");
        console.log("Experiment identity", stored.experiment.id);
        console.log("Snapshot opportunities", yield* Effect.gen(function* () { const { CacheRead } = yield* Effect.promise(() => load("packages/lib/src/duckdb/seam.ts")); const reader = yield* CacheRead; return yield* reader.raw("SELECT in_id, matched_at, was_addressed FROM opportunity"); }).pipe(Effect.provide(CacheReadLayer({ snapshotPath, assetPath: dylib }))));
        console.log("Second measurement", yield* measure());
        const measured = yield* current();
        console.log("Current measured row", JSON.stringify(measured));
        assert.equal(measured?.latest_checkpoint?.suggested, "adopted");
        assert.equal(measured?.latest_checkpoint?.measured?.measurement_status, "measured");
        assert.equal(measured?.latest_checkpoint?.measured?.opportunities, 1);
        assert.equal(measured?.latest_checkpoint?.measured?.addressed, 1);
        console.log("PASS later real derived evidence -> ordinary refresh -> measured current verdict");

        assert.equal((yield* setVerdict({ sigOrId: sig, verdict: "partial" })).status, "ok");
        const checkpointRows = () => judgment.rows(Schema.Struct({
            id: TextColumn, measured: TextColumn, suggested: Schema.NullOr(TextColumn),
            user_verdict: Schema.NullOr(TextColumn), observed_at: TextColumn,
        }), "SELECT id, measured, suggested, user_verdict, observed_at FROM checkpoint ORDER BY id");
        const before = JSON.stringify(yield* checkpointRows());
        assert.equal((yield* publish(true))._tag, "completed");
        yield* measure(true);
        assert.equal(JSON.stringify(yield* checkpointRows()), before);
        assert.equal((yield* current())?.locked_verdict, "partial");
        console.log("PASS user verdict and complete checkpoint history survive later forced measurement");
    }).pipe(
        Effect.provide(Layer.mergeAll(platform, JudgmentLayer({
            sidecarPath: join(root, "judgment.sqlite"), schemaSql: sidecarDdl,
        }))),
        Effect.scoped,
    ));
    console.log("PASS complete temporary-store improvement cycle");
} finally {
    rmSync(root, { recursive: true, force: true });
    if (previousAuto === undefined) delete process.env.AX_NO_AUTO_INGEST;
    else process.env.AX_NO_AUTO_INGEST = previousAuto;
}
