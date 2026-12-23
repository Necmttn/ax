import { Effect, FileSystem } from "effect";
import { Command, Flag } from "effect/unstable/cli";
import { fetchSkillAudit, SKILL_AUDIT_MAX_DAYS } from "../queries/skill-audit.ts";
import { buildSkillCorrection, renderSkillAudit, renderSkillCorrection } from "../skills/audit-format.ts";
import { catchCacheReadErrorAndExit, stderrExit, writeJsonStdout } from "./output.ts";
import { fail, jsonFlag, positiveLimit, requirePositiveInt } from "./commands/shared.ts";

const shareFlag = Flag.boolean("share").pipe(Flag.withDefault(false));

const requireAuditDays = (days: number): number => {
    const value = requirePositiveInt("skills audit", "days", days);
    if (value > SKILL_AUDIT_MAX_DAYS) {
        fail(
            `axctl skills audit: --days must be at most ${SKILL_AUDIT_MAX_DAYS} (got "${days}")`,
        );
    }
    return value;
};

export const skillsAuditCommand = Command.make("audit", {
    days: Flag.integer("days").pipe(Flag.withDefault(30)),
    limit: positiveLimit(20),
    budgetBytes: Flag.integer("budget-bytes").pipe(Flag.withDefault(8000)),
    share: shareFlag,
    json: jsonFlag,
}, ({ days, limit, budgetBytes, share, json }) => Effect.gen(function* () {
    const report = yield* fetchSkillAudit({
        days: requireAuditDays(days),
        limit: requirePositiveInt("skills audit", "limit", limit),
        budgetBytes: requirePositiveInt("skills audit", "budget-bytes", budgetBytes),
    });
    yield* Effect.promise(() => writeJsonStdout(renderSkillAudit(report, { share, json })));
}).pipe(catchCacheReadErrorAndExit("ax skills audit"))).pipe(Command.withDescription(
    "Review large skills with recent recorded use. Reads the existing snapshot without automatic ingest. " +
    "Markdown by default; --json for structured output. --share removes private identifiers; no upload occurs. " +
    "--days=30 (maximum 36500) --limit=20 --budget-bytes=8000. " +
    "This is a review heuristic, not a quality measurement.",
));

export const skillsReceiptCommand = Command.make("receipt", {
    before: Flag.string("before"),
    after: Flag.string("after"),
    share: shareFlag,
    json: jsonFlag,
}, ({ before, after, share, json }) => Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const original = yield* fs.readFile(before);
    const revised = yield* fs.readFile(after);
    const receipt = buildSkillCorrection(original, revised);
    yield* Effect.promise(() => writeJsonStdout(renderSkillCorrection(receipt, { share, json })));
}).pipe(Effect.catchTag("PlatformError", () => stderrExit(
    "ax skills receipt: cannot read both input files. Check the paths and file permissions.\n", 1,
)))).pipe(Command.withDescription(
    "Compare two explicit files by bytes and SHA-256. Reads files without changing them. " +
    "--before=PATH --after=PATH [--json] [--share]. Share output removes hashes; no upload occurs. " +
    "Quality, cost, and quota effects remain unmeasured.",
));
