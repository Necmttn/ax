/**
 * Pure skill-audit and correction-receipt rendering. No filesystem, no cache.
 * Share output copies no user-controlled text; JSON/Markdown pick allowlisted
 * keys instead of spreading runtime objects.
 */
import { createHash } from "node:crypto";
import { AX_ATTRIBUTION_TEXT, withAxAttribution } from "@ax/lib/shared/attribution";
import type {
    SkillAuditReport,
    SkillAuditRow,
    SkillCorrectionReceipt,
} from "./audit-types.ts";

export type SkillAuditFormatOpts = { readonly share: boolean; readonly json: boolean };

const INTERPRETATION_LIMITS = [
    "Byte counts are cached file size, not tokens, cost, quota, or quality.",
    "Invocations and loads are observations. They do not prove instructions were followed.",
    "Prioritization is a review heuristic, not an effectiveness score.",
    "This output does not measure quality, cost, or quota improvement.",
    "Spar sessions remain in observed counts.",
    "Alias records for the same skill body count separately.",
    "Catalog records can include unresolved skills. missingBytes counts records without cached size.",
] as const;

const RECEIPT_LIMITS = [
    "Byte counts are exact input file bytes, not cached size, tokens, cost, quota, or quality.",
    "A byte change does not show instruction equivalence or performance.",
    "This output does not measure quality, cost, or quota improvement.",
] as const;

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

const asIsoTimestamp = (value: unknown): string | null => {
    if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) return null;
    return Number.isFinite(Date.parse(value)) ? value : null;
};

const formatIso = (value: string | null): string => value ?? "-";

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const MD_SPECIALS = /([\\`*_[\]()|])/g;

const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const asString = (value: unknown): string => (typeof value === "string" ? value : "");
const asFinite = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
const asFiniteOrNull = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

const escapeLocalText = (text: string): string =>
    text
        .replace(CONTROL_CHARS, "")
        .replace(/\r\n|\r|\n/g, " ")
        .replace(/[&<>]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;"))
        .replace(MD_SPECIALS, "\\$1");

const formatBytes = (bytes: number | null): string => (bytes === null ? "-" : String(bytes));

const limitsBlock = (limits: readonly string[]): string =>
    ["## Interpretation limits", ...limits.map((line) => `- ${line}`)].join("\n");

type ShareAuditRow = {
    readonly label: string;
    readonly bytes: number | null;
    readonly invocations: number;
    readonly loads: number;
    readonly observedSessions: number;
};

type LocalAuditRow = {
    readonly id: string;
    readonly name: string;
    readonly bytes: number | null;
    readonly ingestedAt: string | null;
    readonly invocations: number;
    readonly loads: number;
    readonly observedSessions: number;
};

const pickLocalRow = (row: SkillAuditRow): LocalAuditRow => ({
    id: asString(row.id),
    name: asString(row.name),
    bytes: asFiniteOrNull(row.bytes),
    ingestedAt: typeof row.ingestedAt === "string" ? row.ingestedAt : null,
    invocations: asFinite(row.invocations),
    loads: asFinite(row.loads),
    observedSessions: asFinite(row.observedSessions),
});

const pickShareRow = (row: SkillAuditRow, index: number): ShareAuditRow => ({
    label: `Skill ${index + 1}`,
    bytes: asFiniteOrNull(row.bytes),
    invocations: asFinite(row.invocations),
    loads: asFinite(row.loads),
    observedSessions: asFinite(row.observedSessions),
});

const pickReportMeta = (report: SkillAuditReport) => ({
    schemaVersion: 1 as const,
    generatedAt: asIsoTimestamp(report.generatedAt),
    windowStart: asIsoTimestamp(report.windowStart),
    windowDays: asFinite(report.windowDays),
    budgetBytes: asFinite(report.budgetBytes),
    catalogSkills: asFinite(report.catalogSkills),
    missingBytes: asFinite(report.missingBytes),
    observedSkills: asFinite(report.observedSkills),
    candidateSkills: asFinite(report.candidateSkills),
    rows: Array.isArray(report.rows) ? report.rows : [],
});

const auditJson = (report: SkillAuditReport, share: boolean): string => {
    const meta = pickReportMeta(report);
    const rows = share
        ? meta.rows.map((row, index) => pickShareRow(row, index))
        : meta.rows.map((row) => pickLocalRow(row));
    const body: Record<string, unknown> = {
        schemaVersion: meta.schemaVersion,
        generatedAt: meta.generatedAt,
        windowStart: meta.windowStart,
        windowDays: meta.windowDays,
        budgetBytes: meta.budgetBytes,
        catalogSkills: meta.catalogSkills,
        missingBytes: meta.missingBytes,
        observedSkills: meta.observedSkills,
        candidateSkills: meta.candidateSkills,
        shown: rows.length,
        rows,
        interpretationLimits: [...INTERPRETATION_LIMITS],
    };
    if (share) body.attribution = AX_ATTRIBUTION_TEXT;
    return JSON.stringify(body, null, 2);
};

const auditMarkdown = (report: SkillAuditReport, share: boolean): string => {
    const meta = pickReportMeta(report);
    const shown = meta.rows.length;
    const header = share
        ? "| Skill | Bytes | Invocations | Loads | Sessions |"
        : "| Skill | Id | Bytes | Invocations | Loads | Sessions | Ingested |";
    const rule = share
        ? "| --- | ---: | ---: | ---: | ---: |"
        : "| --- | --- | ---: | ---: | ---: | ---: | --- |";
    const lines = meta.rows.map((row, index) => {
        if (share) {
            const picked = pickShareRow(row, index);
            return `| ${picked.label} | ${formatBytes(picked.bytes)} | ${picked.invocations} | ${picked.loads} | ${picked.observedSessions} |`;
        }
        const picked = pickLocalRow(row);
        return `| ${escapeLocalText(picked.name)} | ${escapeLocalText(picked.id)} | ${formatBytes(picked.bytes)} | ${picked.invocations} | ${picked.loads} | ${picked.observedSessions} | ${escapeLocalText(picked.ingestedAt ?? "-")} |`;
    });
    const body = [
        "# Skill audit",
        "",
        `- Window: ${formatIso(meta.windowStart)} to ${formatIso(meta.generatedAt)} · ${meta.windowDays} days`,
        `- Catalog: ${meta.catalogSkills} skills`,
        `- Skill records without cached size: ${meta.missingBytes}`,
        `- Observed: ${meta.observedSkills}`,
        `- Candidates: ${shown} of ${meta.candidateSkills}`,
        `- Budget: ${meta.budgetBytes} bytes`,
        "",
        header,
        rule,
        ...lines,
        "",
        limitsBlock(INTERPRETATION_LIMITS),
    ].join("\n");
    return share ? withAxAttribution(body) : body;
};

export const renderSkillAudit = (
    report: SkillAuditReport,
    opts: SkillAuditFormatOpts,
): string => (opts.json ? auditJson(report, opts.share) : auditMarkdown(report, opts.share));

export const buildSkillCorrection = (
    before: Uint8Array,
    after: Uint8Array,
    now?: Date,
): SkillCorrectionReceipt => ({
    schemaVersion: 1,
    generatedAt: (now ?? new Date()).toISOString(),
    before: { bytes: before.byteLength, sha256: sha256Hex(before) },
    after: { bytes: after.byteLength, sha256: sha256Hex(after) },
    outcome: "not-measured",
});

type Direction = "reduced" | "grew" | "unchanged";

const receiptStats = (receipt: SkillCorrectionReceipt) => {
    const beforeBytes = asFinite(receipt.before?.bytes);
    const afterBytes = asFinite(receipt.after?.bytes);
    const byteDelta = afterBytes - beforeBytes;
    const byteDeltaAbs = Math.abs(byteDelta);
    const direction: Direction = byteDelta < 0 ? "reduced" : byteDelta > 0 ? "grew" : "unchanged";
    const percentReduction = beforeBytes === 0 ? null : ((beforeBytes - afterBytes) / beforeBytes) * 100;
    return {
        schemaVersion: 1 as const,
        generatedAt: asIsoTimestamp(receipt.generatedAt),
        beforeBytes,
        afterBytes,
        beforeSha: asString(receipt.before?.sha256),
        afterSha: asString(receipt.after?.sha256),
        outcome: "not-measured" as const,
        byteDelta,
        byteDeltaAbs,
        direction,
        percentReduction,
    };
};

const formatPercent = (value: number | null): string => {
    if (value === null) return "n/a";
    return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
};

const receiptJson = (receipt: SkillCorrectionReceipt, share: boolean): string => {
    const s = receiptStats(receipt);
    const before = share ? { bytes: s.beforeBytes } : { bytes: s.beforeBytes, sha256: s.beforeSha };
    const after = share ? { bytes: s.afterBytes } : { bytes: s.afterBytes, sha256: s.afterSha };
    const body: Record<string, unknown> = {
        schemaVersion: s.schemaVersion,
        generatedAt: s.generatedAt,
        before,
        after,
        outcome: s.outcome,
        byteDelta: s.byteDelta,
        byteDeltaAbs: s.byteDeltaAbs,
        direction: s.direction,
        percentReduction: s.percentReduction,
        interpretationLimits: [...RECEIPT_LIMITS],
    };
    if (share) body.attribution = AX_ATTRIBUTION_TEXT;
    return JSON.stringify(body, null, 2);
};

const receiptMarkdown = (receipt: SkillCorrectionReceipt, share: boolean): string => {
    const s = receiptStats(receipt);
    const deltaLine =
        s.direction === "unchanged" ? "- Delta: unchanged" : `- Delta: ${s.direction} ${s.byteDeltaAbs} bytes`;
    const lines = [
        "# Skill correction receipt",
        "",
        `- Generated: ${formatIso(s.generatedAt)}`,
        `- Before: ${s.beforeBytes} bytes`,
        `- After: ${s.afterBytes} bytes`,
        deltaLine,
        `- Reduction: ${formatPercent(s.percentReduction)}`,
    ];
    if (!share) {
        lines.push(`- SHA256 before: ${s.beforeSha}`);
        lines.push(`- SHA256 after: ${s.afterSha}`);
    }
    lines.push("- Outcome: not-measured", "", limitsBlock(RECEIPT_LIMITS));
    const body = lines.join("\n");
    return share ? withAxAttribution(body) : body;
};

export const renderSkillCorrection = (
    receipt: SkillCorrectionReceipt,
    opts: SkillAuditFormatOpts,
): string => (opts.json ? receiptJson(receipt, opts.share) : receiptMarkdown(receipt, opts.share));
