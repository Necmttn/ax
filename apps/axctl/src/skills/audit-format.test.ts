import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    AX_ATTRIBUTION_MD,
    AX_ATTRIBUTION_TEXT,
} from "@ax/lib/shared/attribution";
import {
    buildSkillCorrection,
    renderSkillAudit,
    renderSkillCorrection,
} from "./audit-format.ts";
import type { SkillAuditReport, SkillAuditRow, SkillCorrectionReceipt } from "./audit-types.ts";

// Actual store knobs: AX_DUCKDB_SNAPSHOT, AX_DATA_DIR (live db + ingest.lock),
// AX_SIDECAR_PATH, AX_NO_AUTO_INGEST. AX_DUCKDB_PATH and AX_INGEST_LOCK_PATH
// are not configuration variables. Do not change HOME or CODEX_HOME.
const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-audit-format-"));
const previous = {
    AX_NO_AUTO_INGEST: process.env.AX_NO_AUTO_INGEST,
    AX_DUCKDB_SNAPSHOT: process.env.AX_DUCKDB_SNAPSHOT,
    AX_DATA_DIR: process.env.AX_DATA_DIR,
    AX_SIDECAR_PATH: process.env.AX_SIDECAR_PATH,
};
process.env.AX_NO_AUTO_INGEST = "1";
process.env.AX_DUCKDB_SNAPSHOT = join(fixtureRoot, "snapshot.duckdb");
process.env.AX_DATA_DIR = fixtureRoot;
process.env.AX_SIDECAR_PATH = join(fixtureRoot, "judgment.sqlite");

afterAll(() => {
    restoreEnv("AX_NO_AUTO_INGEST", previous.AX_NO_AUTO_INGEST);
    restoreEnv("AX_DUCKDB_SNAPSHOT", previous.AX_DUCKDB_SNAPSHOT);
    restoreEnv("AX_DATA_DIR", previous.AX_DATA_DIR);
    restoreEnv("AX_SIDECAR_PATH", previous.AX_SIDECAR_PATH);
});

const restoreEnv = (name: string, value: string | undefined): void => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
};

const SECRET_NAME = "private-skill/[click](https://evil.example)**boom**<script>";
const SECRET_ID = "skill:private/secret\u0000\u001b[31m";
const SECRET_PROMPT = "do-not-leak-this-prompt";
const SECRET_PATH = "/Users/necmttn/.claude/skills/private";
const NESTED_LEAK = "nested-leak-token";

const baseRow = (over: Partial<SkillAuditRow> = {}): SkillAuditRow => ({
    id: "skill:alpha",
    name: "alpha",
    bytes: 1200,
    ingestedAt: "2026-09-01T00:00:00.000Z",
    invocations: 4,
    loads: 2,
    observedSessions: 3,
    ...over,
});

const baseReport = (over: Partial<SkillAuditReport> = {}): SkillAuditReport => ({
    schemaVersion: 1,
    generatedAt: "2026-09-06T12:00:00.000Z",
    windowStart: "2026-08-07T00:00:00.000Z",
    windowDays: 30,
    budgetBytes: 8000,
    catalogSkills: 120,
    missingBytes: 8,
    observedSkills: 40,
    candidateSkills: 12,
    rows: [baseRow()],
    ...over,
});

const dirtyReport = (): SkillAuditReport =>
    ({
        ...baseReport({
            rows: [
                {
                    ...baseRow({ id: SECRET_ID, name: SECRET_NAME, ingestedAt: "2026-09-02T11:22:33.000Z" }),
                    prompt: SECRET_PROMPT,
                    extra: { nested: NESTED_LEAK, path: SECRET_PATH },
                } as SkillAuditRow,
                baseRow({ id: "skill:beta", name: "beta", bytes: 400, invocations: 1, loads: 9, observedSessions: 1 }),
            ],
        }),
        secretPath: SECRET_PATH,
        prompt: SECRET_PROMPT,
    }) as SkillAuditReport;

const ownKeys = (value: unknown): string[] => {
    if (value === null || typeof value !== "object") return [];
    return Object.keys(value as object);
};

const collectStrings = (value: unknown, acc: string[] = []): string[] => {
    if (typeof value === "string") acc.push(value);
    else if (Array.isArray(value)) for (const item of value) collectStrings(item, acc);
    else if (value !== null && typeof value === "object") {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            acc.push(key);
            collectStrings(child, acc);
        }
    }
    return acc;
};

const assertAuditLimits = (text: string): void => {
    expect(text).toContain("cached file size");
    expect(text).toContain("do not prove instructions were followed");
    expect(text).toContain("review heuristic");
    expect(text).toContain("quality, cost, or quota");
    expect(text).toContain("Spar sessions remain in observed counts.");
};

const assertReceiptLimits = (text: string): void => {
    expect(text).toContain("exact input file bytes");
    expect(text).not.toContain("cached file size");
    expect(text).toContain("instruction equivalence");
    expect(text).toContain("quality, cost, or quota");
};

const assertNoPrivate = (text: string): void => {
    expect(text).not.toContain(SECRET_NAME);
    expect(text).not.toContain("private-skill");
    expect(text).not.toContain(SECRET_ID);
    expect(text).not.toContain("skill:private");
    expect(text).not.toContain(SECRET_PROMPT);
    expect(text).not.toContain(SECRET_PATH);
    expect(text).not.toContain(NESTED_LEAK);
    expect(text).not.toContain("2026-09-02T11:22:33.000Z");
};

describe("renderSkillAudit", () => {
    test("local markdown shows catalog, window, coverage, and total-vs-limit", () => {
        const out = renderSkillAudit(baseReport({ candidateSkills: 12, rows: [baseRow(), baseRow({ id: "skill:beta", name: "beta" })] }), {
            share: false,
            json: false,
        });
        expect(out).toContain("120");
        expect(out).toContain("2026-08-07T00:00:00.000Z");
        expect(out).toContain("2026-09-06T12:00:00.000Z");
        expect(out).toContain("30");
        expect(out).toContain("40");
        expect(out).toContain("8");
        expect(out).toContain("2 of 12");
        expect(out).toContain("8000");
        expect(out).toContain("Invocations");
        expect(out).toContain("Loads");
        expect(out).toContain("alpha");
        expect(out).toContain("skill:alpha");
        expect(out).toContain("2026-09-01T00:00:00.000Z");
        expect(out).toMatch(/Window: 2026-08-07T00:00:00\.000Z to 2026-09-06T12:00:00\.000Z/);
        expect(out).toContain("Spar sessions remain in observed counts.");
        assertAuditLimits(out);
        expect(out).not.toContain(AX_ATTRIBUTION_MD);
        expect(out).not.toContain(AX_ATTRIBUTION_TEXT);
    });

    test("local markdown escapes adversarial skill names and control characters", () => {
        const out = renderSkillAudit(dirtyReport(), { share: false, json: false });
        expect(out).not.toContain("<script>");
        expect(out).not.toContain("[click](https://evil.example)");
        expect(out).not.toContain("\u0000");
        expect(out).not.toContain("\u001b");
        expect(out).toContain("private-skill");
        expect(out).toContain("\\[click\\]");
        expect(out).toContain("&lt;script&gt;");
        assertAuditLimits(out);
    });

    test("share markdown replaces names/ids with Skill N and drops ingestedAt", () => {
        const out = renderSkillAudit(dirtyReport(), { share: true, json: false });
        expect(out).toContain("Skill 1");
        expect(out).toContain("Skill 2");
        expect(out).toContain("Invocations");
        expect(out).toContain("Loads");
        expect(out).not.toContain("ingestedAt");
        expect(out).not.toContain("2026-09-01T00:00:00.000Z");
        expect(out).not.toContain("2026-09-02T11:22:33.000Z");
        assertNoPrivate(out);
        assertAuditLimits(out);
        expect(out).toMatch(/Window: 2026-08-07T00:00:00\.000Z to 2026-09-06T12:00:00\.000Z/);
        expect(out).toContain(AX_ATTRIBUTION_MD);
        expect(out).not.toMatch(/improved|faster|equivalent instructions/i);
    });

    test("share JSON allowlists keys, strips extras, and includes attribution text", () => {
        const parsed = JSON.parse(renderSkillAudit(dirtyReport(), { share: true, json: true })) as Record<string, unknown>;
        expect(ownKeys(parsed).sort()).toEqual([
            "attribution",
            "budgetBytes",
            "candidateSkills",
            "catalogSkills",
            "generatedAt",
            "interpretationLimits",
            "missingBytes",
            "observedSkills",
            "rows",
            "schemaVersion",
            "shown",
            "windowDays",
            "windowStart",
        ]);
        expect(parsed.attribution).toBe(AX_ATTRIBUTION_TEXT);
        expect(parsed.shown).toBe(2);
        expect(parsed.candidateSkills).toBe(12);
        const rows = parsed.rows as Record<string, unknown>[];
        expect(rows).toHaveLength(2);
        expect(ownKeys(rows[0]!).sort()).toEqual([
            "bytes",
            "invocations",
            "label",
            "loads",
            "observedSessions",
        ]);
        expect(rows[0]!.label).toBe("Skill 1");
        expect(rows[1]!.label).toBe("Skill 2");
        expect(rows[0]!.invocations).toBe(4);
        expect(rows[0]!.loads).toBe(2);
        const blob = JSON.stringify(parsed);
        assertNoPrivate(blob);
        expect(blob).not.toContain("ingestedAt");
        expect(blob).not.toContain("prompt");
        expect(blob).not.toContain("secretPath");
        expect(blob).not.toContain("extra");
        const limits = parsed.interpretationLimits as string[];
        expect(limits.join("\n")).toContain("cached file size");
        expect(limits.join("\n")).toContain("do not prove instructions were followed");
        expect(limits.join("\n")).toContain("review heuristic");
        expect(limits.join("\n")).toContain("quality, cost, or quota");
        expect(limits.join("\n")).toContain("Spar sessions remain in observed counts.");
    });

    test("local JSON keeps escaped-safe names and still drops extra nested fields", () => {
        const parsed = JSON.parse(renderSkillAudit(dirtyReport(), { share: false, json: true })) as Record<string, unknown>;
        expect(ownKeys(parsed)).not.toContain("secretPath");
        expect(ownKeys(parsed)).not.toContain("prompt");
        expect(ownKeys(parsed)).not.toContain("attribution");
        const rows = parsed.rows as Record<string, unknown>[];
        expect(ownKeys(rows[0]!).sort()).toEqual([
            "bytes",
            "id",
            "ingestedAt",
            "invocations",
            "loads",
            "name",
            "observedSessions",
        ]);
        expect(rows[0]!.name).toBe(SECRET_NAME);
        expect(rows[0]!.id).toBe(SECRET_ID);
        expect(JSON.stringify(parsed)).not.toContain(SECRET_PROMPT);
        expect(JSON.stringify(parsed)).not.toContain(NESTED_LEAK);
        expect(collectStrings(parsed)).not.toContain(SECRET_PATH);
        assertAuditLimits(JSON.stringify(parsed.interpretationLimits));
    });

    test("empty report still prints catalog/window/limits and no skill rows", () => {
        const report = baseReport({ candidateSkills: 0, rows: [] });
        const md = renderSkillAudit(report, { share: false, json: false });
        expect(md).toContain("0 of 0");
        expect(md).toContain("120");
        expect(md).not.toContain("Skill 1");
        assertAuditLimits(md);
        const json = JSON.parse(renderSkillAudit(report, { share: true, json: true })) as { rows: unknown[] };
        expect(json.rows).toEqual([]);
        expect(json).toHaveProperty("attribution");
    });

    test("does not mutate the input report or rows", () => {
        const report = dirtyReport();
        const snapshot = structuredClone(report);
        renderSkillAudit(report, { share: true, json: true });
        renderSkillAudit(report, { share: false, json: false });
        expect(report).toEqual(snapshot);
    });

    test("share drops malformed generatedAt and windowStart instead of copying them", () => {
        const poisonAt = "2026-09-06T12:00:00.000Z](https://evil.example/private)";
        const poisonStart = "[click](/Users/necmttn/.claude/skills/secret.md)";
        const report = baseReport({ generatedAt: poisonAt, windowStart: poisonStart });
        const md = renderSkillAudit(report, { share: true, json: false });
        expect(md).not.toContain(poisonAt);
        expect(md).not.toContain(poisonStart);
        expect(md).not.toContain("evil.example");
        expect(md).not.toContain("/Users/necmttn");
        expect(md).not.toContain("[click]");
        expect(md).toContain("Spar sessions remain in observed counts.");
        const parsed = JSON.parse(renderSkillAudit(report, { share: true, json: true })) as Record<string, unknown>;
        expect(parsed.generatedAt).toBeNull();
        expect(parsed.windowStart).toBeNull();
        expect(JSON.stringify(parsed)).not.toContain("evil.example");
        expect(JSON.stringify(parsed)).not.toContain("/Users/necmttn");
    });
});

describe("buildSkillCorrection", () => {
    const now = new Date("2026-09-06T15:04:05.000Z");

    test("hashes FIPS empty and abc vectors by byte length, not file IO", () => {
        const empty = new Uint8Array();
        const abc = Uint8Array.from([97, 98, 99]);
        const emptyReceipt = buildSkillCorrection(empty, abc, now);
        expect(emptyReceipt).toEqual({
            schemaVersion: 1,
            generatedAt: "2026-09-06T15:04:05.000Z",
            before: {
                bytes: 0,
                sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            },
            after: {
                bytes: 3,
                sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            },
            outcome: "not-measured",
        });
    });

    test("counts UTF-8 bytes for multibyte input and does not mutate buffers", () => {
        const before = new TextEncoder().encode("é"); // 2 bytes
        const after = new TextEncoder().encode("😀"); // 4 bytes
        const beforeCopy = Uint8Array.from(before);
        const afterCopy = Uint8Array.from(after);
        const receipt = buildSkillCorrection(before, after, now);
        expect(receipt.before.bytes).toBe(2);
        expect(receipt.after.bytes).toBe(4);
        expect(before).toEqual(beforeCopy);
        expect(after).toEqual(afterCopy);
        expect(receipt.outcome).toBe("not-measured");
    });

    test("equal files keep matching hashes and byte lengths", () => {
        const bytes = Uint8Array.from([1, 2, 3, 4]);
        const receipt = buildSkillCorrection(bytes, Uint8Array.from(bytes), now);
        expect(receipt.before.bytes).toBe(4);
        expect(receipt.after.bytes).toBe(4);
        expect(receipt.before.sha256).toBe(receipt.after.sha256);
        expect(receipt.before.sha256).toHaveLength(64);
    });
});

describe("renderSkillCorrection", () => {
    const now = new Date("2026-09-06T15:04:05.000Z");
    const receiptOf = (before: Uint8Array, after: Uint8Array): SkillCorrectionReceipt =>
        buildSkillCorrection(before, after, now);

    test("local markdown shows bytes, signed delta, percent, and hashes", () => {
        const receipt = receiptOf(new Uint8Array(100), new Uint8Array(75));
        const out = renderSkillCorrection(receipt, { share: false, json: false });
        expect(out).toContain("100");
        expect(out).toContain("75");
        expect(out).toContain("reduced");
        expect(out).toContain("25");
        expect(out).toContain(receipt.before.sha256);
        expect(out).toContain(receipt.after.sha256);
        expect(out).toContain("not-measured");
        expect(out).toContain("instruction equivalence");
        assertReceiptLimits(out);
        expect(out).not.toContain(AX_ATTRIBUTION_MD);
        expect(out).not.toMatch(/\bimproved\b|\bfaster\b|\bequivalent\b/i);
    });

    test("share markdown and JSON drop hashes and add attribution", () => {
        const receipt = receiptOf(new Uint8Array(100), new Uint8Array(75));
        const md = renderSkillCorrection(receipt, { share: true, json: false });
        expect(md).toContain("reduced");
        expect(md).not.toContain(receipt.before.sha256);
        expect(md).not.toContain(receipt.after.sha256);
        expect(md).toContain(AX_ATTRIBUTION_MD);
        assertReceiptLimits(md);

        const parsed = JSON.parse(renderSkillCorrection(receipt, { share: true, json: true })) as Record<string, unknown>;
        expect(parsed.attribution).toBe(AX_ATTRIBUTION_TEXT);
        const before = parsed.before as Record<string, unknown>;
        const after = parsed.after as Record<string, unknown>;
        expect(ownKeys(before)).toEqual(["bytes"]);
        expect(ownKeys(after)).toEqual(["bytes"]);
        expect(JSON.stringify(parsed)).not.toContain(receipt.before.sha256);
        expect(parsed.percentReduction).toBe(25);
        expect(parsed.direction).toBe("reduced");
        expect(parsed.byteDeltaAbs).toBe(25);
        expect(parsed.outcome).toBe("not-measured");
        expect(ownKeys(parsed)).not.toContain("secret");
        const limits = parsed.interpretationLimits as string[];
        expect(limits.join("\n")).toContain("exact input file bytes");
        expect(limits.join("\n")).not.toContain("cached file size");
    });

    test("zero baseline yields null percent; growth and empty files are honest", () => {
        const empty = renderSkillCorrection(receiptOf(new Uint8Array(), new Uint8Array()), { share: false, json: true });
        const emptyParsed = JSON.parse(empty) as Record<string, unknown>;
        expect(emptyParsed.percentReduction).toBeNull();
        expect(emptyParsed.direction).toBe("unchanged");
        expect(emptyParsed.byteDeltaAbs).toBe(0);

        const grew = JSON.parse(
            renderSkillCorrection(receiptOf(new Uint8Array(10), new Uint8Array(20)), { share: false, json: true }),
        ) as Record<string, unknown>;
        expect(grew.direction).toBe("grew");
        expect(grew.byteDelta).toBe(10);
        expect(grew.byteDeltaAbs).toBe(10);
        expect(grew.percentReduction).toBe(-100);

        const fromEmpty = JSON.parse(
            renderSkillCorrection(receiptOf(new Uint8Array(), new Uint8Array(4)), { share: false, json: true }),
        ) as Record<string, unknown>;
        expect(fromEmpty.percentReduction).toBeNull();
        expect(fromEmpty.direction).toBe("grew");

        const localMd = renderSkillCorrection(receiptOf(new Uint8Array(10), new Uint8Array(20)), {
            share: false,
            json: false,
        });
        expect(localMd).toContain("grew");
        expect(localMd).toContain(receiptOf(new Uint8Array(10), new Uint8Array(20)).before.sha256);
    });

    test("runtime extras on the receipt never leak through spread", () => {
        const clean = receiptOf(new Uint8Array(8), new Uint8Array(4));
        const dirty = {
            ...clean,
            secret: SECRET_PROMPT,
            before: { ...clean.before, path: SECRET_PATH },
            after: { ...clean.after, nested: { leak: NESTED_LEAK } },
        } as SkillCorrectionReceipt;
        const json = renderSkillCorrection(dirty, { share: true, json: true });
        const md = renderSkillCorrection(dirty, { share: false, json: false });
        expect(json).not.toContain(SECRET_PROMPT);
        expect(json).not.toContain(SECRET_PATH);
        expect(json).not.toContain(NESTED_LEAK);
        expect(md).not.toContain(SECRET_PROMPT);
        expect(md).not.toContain(SECRET_PATH);
        const parsed = JSON.parse(json) as Record<string, unknown>;
        expect(ownKeys(parsed.before as object)).toEqual(["bytes"]);
        expect(ownKeys(parsed.after as object)).toEqual(["bytes"]);
    });

    test("does not mutate the receipt", () => {
        const receipt = receiptOf(new Uint8Array(5), new Uint8Array(5));
        const snapshot = structuredClone(receipt);
        renderSkillCorrection(receipt, { share: true, json: true });
        renderSkillCorrection(receipt, { share: false, json: false });
        expect(receipt).toEqual(snapshot);
    });

    test("share drops a malformed generatedAt instead of copying it", () => {
        const clean = receiptOf(new Uint8Array(8), new Uint8Array(4));
        const poison = "2026-09-06T15:04:05.000Z **leak** [x](https://evil.example)";
        const dirty = { ...clean, generatedAt: poison } as SkillCorrectionReceipt;
        const md = renderSkillCorrection(dirty, { share: true, json: false });
        const parsed = JSON.parse(renderSkillCorrection(dirty, { share: true, json: true })) as Record<string, unknown>;
        expect(md).not.toContain(poison);
        expect(md).not.toContain("evil.example");
        expect(md).not.toContain("**leak**");
        expect(parsed.generatedAt).toBeNull();
        expect(JSON.stringify(parsed)).not.toContain("evil.example");
        assertReceiptLimits(md);
    });
});
