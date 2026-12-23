#!/usr/bin/env bun
import { Cause, Effect, Exit, Layer } from "effect";
import { BunFileSystem, BunPath, BunRuntime } from "@effect/platform-bun";
import { CliOutput, Command, HelpDoc } from "effect/unstable/cli";
import { AxConfigLive } from "@ax/lib/config";
import { ProcessServiceLive } from "@ax/lib/process";
import { CacheRead } from "@ax/lib/duckdb/seam";
import { CacheReadLive } from "../duckdb-embed-wiring.ts";
import { JudgmentLive } from "../judgment.ts";
import { maybePrintStarNudge } from "./star-nudge.ts";
import { insightsCommand, reportCommand, timelineCommand, reportRuntime } from "./commands/report.ts";
import { signalsCommand, signalsRuntime } from "./commands/signals.ts";
import { evidenceCommand, evidenceRuntime } from "./commands/evidence.ts";
import { contextCommand, contextRuntime } from "./commands/context.ts";
import { projectCommand, projectRuntime } from "./commands/project.ts";
import { serveCommand, mcpCommand, tuiCommand, serveRuntime } from "./commands/serve.ts";
import { otlpdCommand, otlpdRuntime } from "./commands/otlpd.ts";
import { shareCommand, shareRuntime } from "./commands/share.ts";
import { starCommand, starRuntime } from "./commands/star.ts";
import { dogfoodCommand, dogfoodRuntime } from "./commands/dogfood.ts";
import { costsGroupCommand, locCommand, pricingCommand, costsRuntime } from "./commands/costs.ts";
import { costCommand, axCostRuntime } from "./commands/ax-cost.ts";
import { otelCommand, axOtelRuntime } from "./commands/ax-otel.ts";
import { runsCommand, axRunsRuntime } from "./commands/runs.ts";
import { segmentCommand, segmentRuntime } from "./commands/segment.ts";
import { memoryCommand, axMemoryRuntime } from "./commands/ax-memory.ts";
import { quotaCommand, quotaRuntime } from "./commands/quota.ts";
import { dojoCommand, dojoRuntime } from "./commands/dojo.ts";
import { profileCommand, axProfileRuntime } from "./commands/profile.ts";
import { contributeCommand, contributeRuntime } from "./commands/contribute.ts";
import { dispatchesRootCommand, axDispatchesRuntime } from "./commands/ax-dispatches.ts";
import { routingRootCommand, axRoutingRuntime } from "./commands/ax-routing.ts";
import { directivesRootCommand, axDirectivesRuntime } from "./commands/ax-directives.ts";
import { thinkingCommand, axThinkingRuntime } from "./commands/ax-thinking.ts";
import { promptsCommand, axPromptsRuntime } from "./commands/ax-prompts.ts";
import { digestCommand, digestRuntime } from "./commands/digest.ts";
import { teamCommand, teamRuntime } from "./commands/team.ts";
import { usageCommand, usageRuntime } from "./commands/usage.ts";
import { recallCommand, recallRuntime } from "./commands/recall.ts";
import { hookCommand, hooksCommand, hooksRuntime } from "./commands/hooks.ts";
import { retroCommand, retroRuntime } from "./commands/retro.ts";
import { improveCommand, improveRuntime } from "./commands/improve.ts";
import { wrappedCommand, wrappedRuntime } from "./commands/wrapped.ts";
import { sessionsCommand, sessionsRuntime } from "./commands/sessions.ts";
import { skillsCommand, rolesCommand, skillsRuntime } from "./commands/skills.ts";
import { classifiersCommand, classifiersRuntime } from "./commands/classifiers.ts";
import {
    ingestCommand,
    deriveCommand,
    deriveSignalsCommand,
    deriveIntentsCommand,
    ingestRuntime,
    detectRemovedIngestFlag,
} from "./commands/ingest.ts";
import { entryHidden, entryRuntime, resolveRuntime, routeRuntime, type RuntimeManifest } from "./commands/manifest.ts";
import { parseCsvFlag } from "./commands/shared.ts";
import {
    versionCommand,
    updateCommand,
    installCommand,
    setupCommand,
    daemonCommand,
    doctorCommand,
    uninstallCommand,
    lifecycleRuntime,
} from "./commands/lifecycle.ts";
import { AX_VERSION, liveVersionDeps, printVersion } from "./version.ts";
import { appendUsageRecord, defaultUsageLogPath, redactInvocation } from "../usage/record.ts";
import { stderrExit } from "./output.ts";
import { agentsCommand, agentsRuntime } from "../agents/cli.ts";
import { BackgroundIngestSpawnerLive, withIngestStalenessPreflight } from "../queries/ingest-staleness.ts";
import { ALL_STAGES } from "../ingest/stage/registry.ts";
import { IngestRuntimeLayer, ingestRuntimeLayerWith, withoutCacheRead } from "../ingest/stage/runtime.ts";
import { ConsoleTransportLayer } from "@ax/lib/live-traces/transports/console";
import { pipelineTraceTransportLayer, tuiTraceTransportLayer } from "./ingest-trace-progress.ts";
import type { ProgressStage } from "./progress.ts";
import { isDefaultCommand } from "./commands/visible-commands.ts";

const devOnlyCommands = process.env.AX_DEV === "1" ? [dogfoodCommand] : [];

// Spread of every family RuntimeManifest (18 commands/<family>.ts modules +
// src/agents/cli.ts). effect-cli.test.ts enforces that every registered
// top-level command appears here, so new families can't silently fall through
// to the no-DB Proxy at runtime. Each entry carries BOTH facets of the
// per-command metadata: routing (runtime) and visibility (hidden) - see
// commands/manifest.ts for the entry shape (#248).
export const RUNTIME_BY_COMMAND: RuntimeManifest = {
    ...agentsRuntime,
    ...reportRuntime,
    ...signalsRuntime,
    ...evidenceRuntime,
    ...contextRuntime,
    ...projectRuntime,
    ...serveRuntime,
    ...otlpdRuntime,
    ...shareRuntime,
    ...starRuntime,
    ...dogfoodRuntime,
    ...costsRuntime,
    ...axCostRuntime,
    ...axOtelRuntime,
    ...axRunsRuntime,
    ...segmentRuntime,
    ...axMemoryRuntime,
    ...quotaRuntime,
    ...dojoRuntime,
    ...axProfileRuntime,
    ...contributeRuntime,
    ...axDispatchesRuntime,
    ...axRoutingRuntime,
    ...axDirectivesRuntime,
    ...axThinkingRuntime,
    ...axPromptsRuntime,
    ...digestRuntime,
    ...teamRuntime,
    ...usageRuntime,
    ...recallRuntime,
    ...hooksRuntime,
    ...retroRuntime,
    ...improveRuntime,
    ...wrappedRuntime,
    ...sessionsRuntime,
    ...skillsRuntime,
    ...classifiersRuntime,
    ...ingestRuntime,
    ...lifecycleRuntime,
};

// Registration order does not control the default help surface. The command
// surface registry in visible-commands.ts supplies that policy. Family
// manifests can still hard-hide internal maintenance commands.
const registeredCommands: ReadonlyArray<Command.Command.Any> = [
    // Core verbs - shown in `axctl --help` in this order.
    installCommand,
    setupCommand,
    doctorCommand,
    ingestCommand,
    serveCommand,
    sessionsCommand,
    recallCommand,
    skillsCommand,
    improveCommand,
    costCommand,
    profileCommand,
    shareCommand,
    // Public commands reached by exact name or the full reference.
    wrappedCommand,
    retroCommand,
    signalsCommand,
    rolesCommand,
    hooksCommand,
    otlpdCommand,
    mcpCommand,
    tuiCommand,
    otelCommand,
    runsCommand,
    segmentCommand,
    memoryCommand,
    quotaCommand,
    dojoCommand,
    contributeCommand,
    dispatchesRootCommand,
    routingRootCommand,
    directivesRootCommand,
    thinkingCommand,
    promptsCommand,
    digestCommand,
    teamCommand,
    usageCommand,
    // Maintenance / plumbing verbs - hidden via their family manifests.
    deriveCommand,
    deriveSignalsCommand,
    deriveIntentsCommand,
    insightsCommand,
    classifiersCommand,
    reportCommand,
    costsGroupCommand,
    locCommand,
    pricingCommand,
    contextCommand,
    hookCommand,
    agentsCommand,
    projectCommand,
    evidenceCommand,
    timelineCommand,
    versionCommand,
    updateCommand,
    daemonCommand,
    uninstallCommand,
    starCommand,
    ...devOnlyCommands,
];

/**
 * Manifest-hidden commands are internal. Public surface filtering happens in
 * the help formatter so advanced commands remain in shell completions.
 */
const withManifestVisibility = (command: Command.Command.Any): Command.Command.Any => {
    const entry = RUNTIME_BY_COMMAND[command.name];
    const hidden = entry === undefined || entryHidden(entry);
    return hidden ? Command.withHidden(command) : command;
};

export const rootCommand = Command.make("axctl").pipe(
    Command.withDescription("ax local memory and telemetry for coding agents"),
    Command.withSubcommands(registeredCommands.map(withManifestVisibility)),
);

/** Filter only root help. Parsing, completion, and nested help keep the full
 * public command tree. */
export const filterDefaultHelp = (doc: HelpDoc.HelpDoc): HelpDoc.HelpDoc => {
    if (doc.usage !== "axctl <subcommand> [flags]" || doc.subcommands === undefined) return doc;
    const subcommands = doc.subcommands.flatMap((group): ReadonlyArray<HelpDoc.SubcommandGroupDoc> => {
        const commands = group.commands.filter((command) => isDefaultCommand(command.name));
        if (commands.length === 0) return [];
        return [{ ...group, commands: [commands[0]!, ...commands.slice(1)] }];
    });
    return {
        ...doc,
        subcommands,
    };
};

const defaultCliFormatter = CliOutput.defaultFormatter();
const cliFormatter: CliOutput.Formatter = {
    ...defaultCliFormatter,
    formatHelpDoc: (doc) => defaultCliFormatter.formatHelpDoc(filterDefaultHelp(doc)),
};

/**
 * Run the CLI command tree. Returns an Effect typed as needing only
 * `CacheRead`; the cast bridges an Effect v4 beta gap where
 * `Command.runWith`'s `Environment` services (Stdio/Path/FileSystem/
 * Terminal/ChildProcessSpawner) are surfaced as compile-time requirements
 * even though they are satisfied implicitly at runtime. This is the only
 * place the cast lives - callers stay type-safe.
 */
const runCli = (args: ReadonlyArray<string>): Effect.Effect<void, unknown, CacheRead> =>
    Command.runWith(rootCommand, { version: AX_VERSION })(args).pipe(
        Effect.provide(CliOutput.layer(cliFormatter)),
    ) as unknown as Effect.Effect<void, unknown, CacheRead>;

/** CLI invocation that has had every requirement satisfied. */
type CliProgram = Effect.Effect<void, unknown, never>;

/**
 * Provide IngestRuntimeLayer (`AppLayer` + `StageRegistryDefault` +
 * `StageSourceLayers`) for the ingest command so the CLI handler can
 * yield* StageRegistry.
 *
 * Transport selection for the ingest live-trace spans:
 *   - `--debug`            → ConsoleTransport (raw JSON events to stderr)
 *   - interactive terminal → PipelineTraceTransport (animated step pipeline)
 *   - piped / CI / AX_PROGRESS=off → silent NoopTransport (from `AppLayer`), so
 *     machine-readable stdout (e.g. `--progress=json`) stays clean.
 * All transports write to **stderr**, never stdout.
 */
/** The stages a run will execute, resolved synchronously for sizing the
 *  OpenTUI progress footer. Mirrors `resolveIngestStages` against the default
 *  registry; over-estimates for `ingest here` (its --stages is injected later),
 *  which only means a slightly taller footer. */
const resolveProgressStages = (args: ReadonlyArray<string>): ProgressStage[] => {
    const stagesArg = args.find((a) => a.startsWith("--stages="));
    const keys = stagesArg
        ? parseCsvFlag(stagesArg.slice("--stages=".length))
        : args.includes("--derive-only")
            ? ALL_STAGES.filter((s) => s.meta.tags.includes("derive")).map((s) => s.meta.key)
            : ALL_STAGES.map((s) => s.meta.key);
    return keys.map((key) => ({ source: "ingest", stage: key }));
};

const withIngest = (args: ReadonlyArray<string>): CliProgram => {
    const debug = args.includes("--debug");
    const interactive = process.stderr.isTTY === true;
    const progressEnv = (process.env.AX_PROGRESS ?? "").toLowerCase();
    const progressFlag = (args.find((a) => a.startsWith("--progress=")) ?? "")
        .slice("--progress=".length)
        .toLowerCase();
    const mode = progressFlag || progressEnv; // "", off, on, pipeline, plain
    const wantPlain = mode === "plain";
    // Force progress even when stderr isn't an interactive TTY (piped, tmux, a
    // terminal that doesn't report a TTY).
    const force =
        process.env.AXCTL_PROGRESS_FORCE_PIPELINE === "1" ||
        mode === "on" || mode === "pipeline" || mode === "plain";

    // Renderer selection:
    //   --debug             -> raw trace JSON (console)
    //   AX_PROGRESS=off      -> silent
    //   --progress=plain     -> plain per-stage lines (any terminal)
    //   interactive TTY      -> OpenTUI split-footer board (the rich default)
    //   forced, non-TTY      -> plain per-stage lines
    //   non-TTY, no force    -> silent
    // OpenTUI renders into a stdout split-footer, so it needs BOTH streams on a
    // TTY; otherwise fall back to plain stderr lines.
    const tuiCapable = interactive && process.stdout.isTTY === true;
    const transport = debug
        ? ConsoleTransportLayer
        : mode === "off"
            ? undefined
            : wantPlain
                ? pipelineTraceTransportLayer("plain", resolveProgressStages(args))
                : tuiCapable
                    ? tuiTraceTransportLayer(resolveProgressStages(args))
                    : interactive || force
                        ? pipelineTraceTransportLayer("plain", resolveProgressStages(args))
                        : undefined;
    // The transport must be wired BENEATH TraceSinkLive (via ingestRuntimeLayerWith),
    // not merged on top of the already-built IngestRuntimeLayer - otherwise the sink keeps
    // its default NoopTransport and every event is dropped (no animation, no --debug).
    // `JudgmentLive` rides along because judgment-domain ingest stages (skills'
    // frontmatter role tags, digest's open-proposal count) resolve `Judgment`.
    // That is safe HERE and not for `CacheRead`: the sidecar has no snapshot and
    // no publish step, so a row a stage writes is visible to the next statement
    // in the same run - see the note in `apps/axctl/src/judgment.ts`. The daemon
    // ingest runtime (`dashboard/serve-runtime.ts`) already merges it.
    const layer = Layer.merge(
        transport ? ingestRuntimeLayerWith(transport) : IngestRuntimeLayer,
        JudgmentLive,
    );
    return runCli(args).pipe(
        // OTLP correlation moved INSIDE the run (ingest/run.ts): it writes
        // telemetry_of edges, so it needs the lock-held live writer, not a
        // post-hoc tap on a runtime that no longer holds one.
        withoutCacheRead,
        Effect.provide(layer),
        Effect.scoped,
    );
};

/**
 * The no-engine runtime. Used by lifecycle commands
 * (install/doctor/uninstall/version/update) and unknown commands / typos -
 * none of these read stored data, so they get the platform layers and
 * nothing that opens a file or a socket on the way in.
 */
const withoutDb = (args: ReadonlyArray<string>): CliProgram =>
    // Lifecycle commands (install/setup/doctor/uninstall) are
    // @effect/platform-native and require FileSystem + Path. Provide the real
    // Bun-backed layers here.
    runCli(args).pipe(
        Effect.provide(Layer.mergeAll(BunFileSystem.layer, BunPath.layer, CacheReadLive, JudgmentLive)),
    );

/**
 * The v2 read runtime: everything a query command needs and nothing more -
 * `CacheRead` over the published DuckDB snapshot, `AxConfig`, the platform
 * layers, and `ProcessService` (git, for `--scope=here`).
 *
 * Nothing here opens a network connection, which is the whole point of the v2
 * cut-over: `ax recall` works on a machine that has never run a database
 * daemon.
 */
const withCache = (
    args: ReadonlyArray<string>,
    options: { readonly autoIngest: boolean },
): CliProgram =>
    // The stale-graph warning (#697) and the freshness drive it feeds (with no
    // ax-watch LaunchAgent, a stale graph forks its own debounced background
    // `ax ingest`) run here, as a pre-flight rather than an `ensuring`
    // finalizer: handlers that call `process.exit` bypass Effect finalizers,
    // and those are exactly the paths a stale graph makes look wrong. It reads
    // the snapshot's own freshness through `CacheRead`, so it costs one
    // embedded query and opens nothing.
    withIngestStalenessPreflight(runCli(args), options).pipe(
        Effect.provide(
            Layer.mergeAll(
                AxConfigLive.pipe(Layer.provideMerge(Layer.mergeAll(BunFileSystem.layer, BunPath.layer))),
                ProcessServiceLive,
                CacheReadLive,
                JudgmentLive,
                BackgroundIngestSpawnerLive,
            ),
        ),
        Effect.scoped,
    );

// Commands routed onto the WRITE runtime - i.e. the ingest pipeline, which
// takes the ingest lock and writes the live DuckDB database. Everything else
// reads the published snapshot through `withCache`, or touches no stored data
// at all through `withoutDb`. Derived - do not hand-edit; declare runtime in
// the owning commands/<family>.ts manifest instead. db-conditional families
// are excluded: dispatch resolves them per-invocation via resolveRuntime.
//
// The name doesn't match current semantics - it now marks commands routed
// onto the write/ingest runtime, not literally "opens a database connection" -
// but is load-bearing in effect-cli.test.ts, which asserts membership per
// family.
export const DB_COMMANDS: ReadonlySet<string> = new Set(
    Object.entries(RUNTIME_BY_COMMAND)
        .map(([name, entry]) => [name, entryRuntime(entry)] as const)
        .filter(([, runtime]) => runtime === "ingest")
        .map(([name]) => name),
);

// Moved to commands/ingest.ts (Phase 2 CLI split); re-exported here for the
// existing test contract (effect-cli.test.ts imports them from index.ts).
export { resolveIngestStages, detectRemovedIngestFlag, insightsOnlyConflicts } from "./commands/ingest.ts";

/**
 * Route raw argv to a CLI program. Every branch RETURNS its Effect so the
 * whole invocation runs as ONE main fiber under `BunRuntime.runMain`. That
 * makes SIGINT/SIGTERM interrupt the fiber, which lets finalizers actually
 * run (DuckDB close, TraceSink/OTLP flush, the ingest_run finish row +
 * ingest-lock release) instead of hard-killing mid-run and stranding
 * `ingest_run` rows in status "running".
 *
 * The one remaining non-Effect legacy path (`-V`/`--version` flag printing)
 * is wrapped in `Effect.promise`; a rejection becomes a defect and flows
 * through the same `reportCliFailure` path the old `.catch` handled.
 */
const dispatch = (args: ReadonlyArray<string>): Effect.Effect<void, unknown> => {
    if (args[0] === undefined) {
        // Bare `ax`: brand landing (ASCII wordmark) then the command list.
        return Effect.gen(function* () {
            const { formatLandingBanner } = yield* Effect.promise(() => import("./banner.ts"));
            process.stdout.write(formatLandingBanner(AX_VERSION, process.stdout.isTTY === true) + "\n");
            yield* withoutDb(["--help"]);
        });
    }
    if (args[0] === "help" || args[0] === "--help" || args[0] === "-h") {
        return withoutDb(["--help"]);
    }
    if (args[0] === "-V" || args[0] === "-v" || args[0] === "--version") {
        return Effect.promise(() => printVersion(args.slice(1), liveVersionDeps));
    }
    if (args[0] === "upgrade") {
        return withoutDb(["update", ...args.slice(1)]);
    }
    if (args[0] === "ingest") {
        // Effect's CLI parser silently ignores unknown flags, so the removed
        // `--*-only` flags would otherwise no-op into a full ingest. Reject
        // them up-front against raw argv before Effect strips them. Nothing
        // has been acquired yet, so a direct exit(2) is finalizer-safe.
        const removed = detectRemovedIngestFlag(args.slice(1));
        if (removed) {
            return stderrExit(
                `axctl ingest: ${removed.flag} was removed. Use ${removed.replacement} instead.\n`,
                2,
            );
        }
        return withIngest(args);
    }
    // Routing is manifest-owned: resolve the family's declared entry (static,
    // db-conditional, or metadata-wrapped - see commands/manifest.ts) to the
    // concrete runtime for this invocation, so dispatch never hard-codes
    // command or subcommand names. Unknown commands / typos fall through to
    // withoutDb for a fast "unknown command" instead of a DB connect timeout.
    const declared = RUNTIME_BY_COMMAND[args[0]];
    if (declared !== undefined) {
        const route = routeRuntime(resolveRuntime(declared, args));
        return route.kind === "ingest"
            ? withIngest(args)
            : route.kind === "cache"
                ? withCache(args, { autoIngest: route.autoIngest })
                : withoutDb(args);
    }
    return withoutDb(args);
};

/**
 * Legacy `axctl error:` reporting, run INSIDE the effect so `runMain`
 * (invoked with `disableErrorReporting: true`) never pretty-logs the cause
 * itself. Stays silent for:
 *   - interruption-only causes (Ctrl-C): no error banner, `defaultTeardown`
 *     maps them to exit 130;
 *   - `ShowHelp`: `Command.runWith` already rendered help + the ERROR block;
 *     the failure still propagates so `defaultTeardown` exits 1, matching the
 *     old `.catch` path for usage errors.
 */
const reportCliFailure = (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
    Effect.sync(() => {
        if (Cause.hasInterruptsOnly(cause)) return;
        const err = Cause.squash(cause);
        if (err && typeof err === "object" && "_tag" in err && err._tag === "ShowHelp") return;
        console.error("axctl error:", err);
    });

const recordInvocation = (args: ReadonlyArray<string>, t0: number, exitCode: number): Promise<void> => {
    let repoTopdir: string | null = null;
    try {
        const r = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], { stdout: "pipe", stderr: "ignore" });
        if (r.exitCode === 0) repoTopdir = r.stdout.toString().trim() || null;
    } catch { /* no git / not a repo */ }
    const rec = redactInvocation(args, {
        now: new Date(),
        exitCode,
        durationMs: Math.max(0, Math.round(performance.now() - t0)),
        isTty: process.stderr.isTTY === true,
        repoTopdir,
        version: AX_VERSION,
    });
    return appendUsageRecord(defaultUsageLogPath(), rec);
};

if (import.meta.main) {
    const args = process.argv.slice(2);
    const t0 = performance.now();
    // BunRuntime.runMain makes the CLI the process main fiber: SIGINT/SIGTERM
    // interrupt it (finalizers run), then Runtime.defaultTeardown picks the
    // exit code - 0 success, 1 failure (incl. ShowHelp usage errors), 130 for
    // interruption-only (Ctrl-C). On success with exit code 0 it does NOT call
    // process.exit, so long-lived fire-and-forget commands (`serve`, `mcp`)
    // keep running on their own handles and keep owning their SIGINT shutdown
    // (runMain removes its signal listeners once the main fiber completes).
    // v4 beta runMain has no `disablePrettyLogger` option (only
    // disableErrorReporting + teardown); reportCliFailure owns all
    // user-facing error output.
    BunRuntime.runMain(
        dispatch(args).pipe(
            Effect.tap(() => Effect.promise(() => maybePrintStarNudge(args))),
            Effect.tapCause(reportCliFailure),
            Effect.onExit((exit) =>
                Effect.promise(() => recordInvocation(args, t0, Exit.isSuccess(exit) ? 0 : 1)),
            ),
        ),
        { disableErrorReporting: true },
    );
}
