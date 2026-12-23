import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { duckdbTestSetup } from "@ax/lib/testing/duckdb-dylib";
import { publishCacheFixture, runWithPlatform } from "@ax/lib/testing/cache-fixture";

const root = mkdtempSync(join(tmpdir(), "ax-audit-cli-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const { dtest, dylibPath, tempDir } = await duckdbTestSetup("skills audit CLI", { requireFts: true });
const cli = new URL("./index.ts", import.meta.url).pathname;
const run = (args: string[], snapshot = join(root, "absent.duckdb")) => {
    const child = Bun.spawnSync(["bun", cli, ...args], {
        env: {
            ...process.env,
            AX_DATA_DIR: root,
            AX_DUCKDB_SNAPSHOT: snapshot,
            AX_SIDECAR_PATH: join(root, "judgment.sqlite"),
            AX_USAGE_LOG_PATH: join(root, "usage-log.jsonl"),
            AX_NO_AUTO_INGEST: "1",
            AX_PROGRESS: "off",
            NO_COLOR: "1",
            ...(dylibPath === null ? {} : { AX_DUCKDB_DYLIB: dylibPath }),
        },
        stdout: "pipe", stderr: "pipe",
    });
    return { code: child.exitCode, out: child.stdout.toString(), err: child.stderr.toString() };
};

describe("skills correction receipt", () => {
    test("compares real file bytes without changing inputs or requiring a snapshot", () => {
        const before = join(root, "before.md");
        const after = join(root, "after.md");
        writeFileSync(before, "abcé\n");
        writeFileSync(after, "é\n");
        const result = run(["skills", "receipt", "--before", before, "--after", after, "--json"]);
        expect(result.code, result.err).toBe(0);
        const receipt = JSON.parse(result.out);
        expect(receipt.before.bytes).toBe(6);
        expect(receipt.after.bytes).toBe(3);
        expect(receipt.outcome).toBe("not-measured");
        expect(readFileSync(before, "utf8")).toBe("abcé\n");
        expect(readFileSync(after, "utf8")).toBe("é\n");
        const shared = run(["skills", "receipt", "--before", before, "--after", after, "--json", "--share"]);
        expect(shared.code, shared.err).toBe(0);
        expect(shared.out).not.toContain(root);
        expect(shared.out).not.toContain(receipt.before.sha256);
        expect(shared.out).not.toContain("abcé");
    }, 30_000);

    test("missing file returns an error without exposing its path", () => {
        const result = run(["skills", "receipt", "--before", join(root, "private-secret.md"), "--after", "absent", "--share"]);
        expect(result.code).not.toBe(0);
        expect(result.err).toContain("cannot read both input files");
        expect(result.err).not.toContain("private-secret");
        expect(result.out).toBe("");
    }, 30_000);
});

dtest("audit reports a missing snapshot with empty stdout", () => {
    const result = run(["skills", "audit", "--json"]);
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toContain("ax skills audit: cache error");
}, 30_000);

const invalidAuditFlags = [
    ["--days=0", "--days"],
    ["--days=-1", "--days"],
    ["--limit=0", "--limit"],
    ["--days=36501", "--days"],
    ["--days=1000000000000000", "--days"],
] as const;

for (const [flag, expectedName] of invalidAuditFlags) {
    dtest(`audit rejects ${flag} as a usage error`, () => {
        const result = run(["skills", "audit", flag, "--json"]);
        expect(result.code, `${flag}: ${result.err}`).toBe(2);
        expect(result.out, flag).toBe("");
        expect(result.err, flag).toContain(expectedName);
    }, 30_000);
}

dtest("audit reads a real snapshot and exports anonymous evidence", async () => {
    const now = new Date();
    const fixture = await runWithPlatform(publishCacheFixture(tempDir("audit-cli-"), dylibPath, (w) => Effect.gen(function* () {
        yield* w.put("skill", { id: "private-skill-id", name: "private-project-review", scope: "user", dir_path: "/private/client/skill", content_hash: "private-hash", bytes: 10000, ingested_at: now });
        yield* w.put("session", { id: "private-session", source: "claude", cwd: "/private/client" });
        yield* w.put("turn", { id: "private-turn", session: "private-session", seq: 1, ts: now, role: "assistant" });
        yield* w.put("invoked", { id: "private-inv", in_id: "private-turn", out_id: "private-skill-id", session: "private-session", ts: now });
    })));
    const before = new Bun.CryptoHasher("sha256").update(readFileSync(fixture.snapshotPath)).digest("hex");
    const result = run(["skills", "audit", "--days", "7", "--share", "--json"], fixture.snapshotPath);
    expect(result.code, result.err).toBe(0);
    const report = JSON.parse(result.out);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].invocations).toBe(1);
    expect(report.rows[0].loads).toBe(0);
    expect(report.rows[0].bytes).toBe(10000);
    expect(result.out).not.toContain("private-");
    expect(result.out).not.toContain("/private/");
    expect(new Bun.CryptoHasher("sha256").update(readFileSync(fixture.snapshotPath)).digest("hex")).toBe(before);
}, 60_000);
