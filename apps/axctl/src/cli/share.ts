import { Effect, FileSystem, Layer, Path, type PlatformError } from "effect";
import { execFile } from "node:child_process";
import { CacheReadLive } from "@ax/lib/duckdb/seam";
import { BunFileSystem, BunPath } from "@ax/lib/bun-platform";
import { skipNotFound } from "@ax/lib/shared/fs-error";
import { prettyPrint } from "@ax/lib/json";
import type { AxSessionShare } from "../share/artifact.ts";
import { exportSessionShare } from "../share/exporter.ts";
import { buildShareBundle, type ShareBundle, type ShareNarrationArtifact } from "../share/manifest.ts";
import {
    createSessionGist,
    shareUrlForGist,
    type GistRef,
} from "../share/gist.ts";
import {
    formatSharePreview,
    formatShareSuccess,
    formatStaleUsageWarning,
    hasStaleUsage,
} from "../share/format.ts";
import { redactShareArtifact, redactShareNarration } from "../share/redact.ts";
import {
    ingestShareTranscript,
    locateShareTranscript,
    type ShareIngestOutcome,
    type ShareTranscriptHit,
} from "../share/recover.ts";
import { IngestRuntimeLayer } from "../ingest/stage/runtime.ts";
import { AX_VERSION } from "./version.ts";
import { catchDbErrorAndExit } from "./output.ts";

export interface ShareArgs {
    readonly sessionId: string;
    readonly dryRun: boolean;
    readonly open: boolean;
    readonly public: boolean;
    readonly yes: boolean;
}

export interface ShareCommandDeps {
    readonly exportArtifact: (
        sessionId: string,
        axVersion: string,
    ) => Promise<AxSessionShare | null>;
    /** Find the session's on-disk transcript when it isn't in the graph. */
    readonly locateTranscript: (
        sessionId: string,
    ) => Promise<ShareTranscriptHit | null>;
    /** Targeted ingest of a located transcript (single-flight locked). */
    readonly ingestSession: (
        hit: ShareTranscriptHit,
    ) => Promise<ShareIngestOutcome>;
    readonly publish: (input: {
        readonly bundle: ShareBundle;
        readonly public: boolean;
    }) => Promise<GistRef>;
    /** Optional local `.ax/narrations/<session-id>.json` artifact. */
    readonly loadNarration: (sessionId: string) => Promise<ShareNarrationArtifact | null>;
    readonly open: (ref: GistRef) => Promise<void>;
    readonly writeStdout: (text: string) => void;
    readonly writeStderr: (text: string) => void;
    readonly setExitCode: (code: number) => void;
    readonly clearExitCode: () => void;
}

const SHARE_USAGE = [
    "usage: axctl share <session-id> [--dry-run] [--public] [--open] [--yes]",
].join("\n");

const KNOWN_FLAGS = new Set(["--dry-run", "--open", "--public", "--yes"]);

export function parseShareArgs(args: ReadonlyArray<string>): ShareArgs {
    const positionals: string[] = [];

    for (const arg of args) {
        if (arg.startsWith("--")) {
            if (!KNOWN_FLAGS.has(arg)) throw new Error(`unknown flag ${arg}`);
            continue;
        }
        if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
        positionals.push(arg);
    }

    const sessionId = positionals[0];
    if (sessionId === undefined) throw new Error("missing <session-id>");
    if (positionals.length > 1) throw new Error(`unexpected argument ${positionals[1]}`);

    return {
        sessionId,
        dryRun: args.includes("--dry-run"),
        open: args.includes("--open"),
        public: args.includes("--public"),
        yes: args.includes("--yes"),
    };
}

const openShareUrl = async (ref: GistRef): Promise<void> => {
    if (process.platform !== "darwin") return;

    await new Promise<void>((resolve) => {
        const child = execFile("open", [shareUrlForGist(ref)], () => resolve());
        child.on("error", () => resolve());
    });
};

function isShareNarrationArtifact(value: unknown): value is ShareNarrationArtifact {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        (value as { kind?: unknown }).kind === "narration" &&
        typeof (value as { schema_version?: unknown }).schema_version === "number"
    );
}

/** Read `.ax/narrations/<session-id>.json` from the cwd. Missing file or
 *  malformed JSON → null (the share just has no Story tab); any other fs
 *  error (permissions, IO) re-raises. */
export const loadLocalNarrationEffect = (
    sessionId: string,
): Effect.Effect<ShareNarrationArtifact | null, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =>
    Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const file = path.join(process.cwd(), ".ax", "narrations", `${sessionId}.json`);
        const raw = yield* fs.readFileString(file).pipe(skipNotFound(null));
        if (raw === null) return null;
        try {
            const parsed: unknown = JSON.parse(raw);
            return isShareNarrationArtifact(parsed) ? parsed : null;
        } catch {
            return null;
        }
    });

export const loadLocalNarration = (sessionId: string): Promise<ShareNarrationArtifact | null> =>
    Effect.runPromise(
        loadLocalNarrationEffect(sessionId).pipe(
            Effect.provide(Layer.mergeAll(BunFileSystem.layer, BunPath.layer)),
        ),
    );

/**
 * Export-miss fallback: find the transcript on disk, run a targeted ingest
 * for it (claude: scoped to its project dir; codex: --since window), then
 * retry the export once. Every failure mode writes its own stderr message and
 * sets exit code 1; returns the recovered artifact or null.
 */
async function recoverMissingSession(
    sessionId: string,
    deps: ShareCommandDeps,
): Promise<AxSessionShare | null> {
    const hit = await deps.locateTranscript(sessionId);
    if (hit === null) {
        deps.writeStderr(`axctl share: session ${sessionId} not found\n`);
        deps.setExitCode(1);
        return null;
    }

    deps.writeStderr(
        `axctl share: session ${sessionId} not in graph - ingesting it now…\n`,
    );
    const outcome = await deps.ingestSession(hit);
    if (outcome.kind === "busy") {
        deps.writeStderr(
            `axctl share: session ${sessionId} not in graph and another ingest ` +
                `(pid ${outcome.pid}, ${outcome.command}) is in progress; ` +
                `re-run ax share once it finishes\n`,
        );
        deps.setExitCode(1);
        return null;
    }
    if (outcome.kind === "failed") {
        deps.writeStderr(
            `axctl share: session ${sessionId} not found ` +
                `(targeted ingest of ${hit.path} failed: ${outcome.message})\n`,
        );
        deps.setExitCode(1);
        return null;
    }

    const exported = await deps.exportArtifact(sessionId, AX_VERSION);
    if (exported === null) {
        deps.writeStderr(
            `axctl share: session ${sessionId} not found ` +
                `(ingested ${hit.path}, but the session still did not appear in the graph)\n`,
        );
        deps.setExitCode(1);
        return null;
    }
    return exported;
}

export async function cmdShareWithDeps(
    args: string[],
    deps: ShareCommandDeps,
): Promise<void> {
    let parsed: ShareArgs;
    try {
        parsed = parseShareArgs(args);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        deps.writeStderr(`axctl share: ${message}\n${SHARE_USAGE}\n`);
        deps.setExitCode(2);
        return;
    }
    deps.clearExitCode();

    let exported = await deps.exportArtifact(parsed.sessionId, AX_VERSION);
    if (exported === null) {
        // Export miss (#270): the session a user most wants to share - the
        // live one - is by definition not yet ingested. Locate its transcript
        // on disk, run a targeted ingest, then retry the export once.
        exported = await recoverMissingSession(parsed.sessionId, deps);
        if (exported === null) return; // recoverMissingSession wrote the error + exit code
    }

    const { artifact } = redactShareArtifact(exported);
    // The narration is agent-written prose ABOUT the session (paths, commands,
    // quoted code + error text), and it is published verbatim as its own gist
    // file - so it gets the same scrub as the session artifact, BEFORE the
    // bundle is built. One bundle feeds both --dry-run and publish, so this is
    // the single place that has to be right.
    const loadedNarration = await deps.loadNarration(artifact.session.id);
    const redactedNarration = loadedNarration ? redactShareNarration(loadedNarration) : null;
    const bundle = buildShareBundle(artifact, redactedNarration?.narration);

    if (hasStaleUsage(artifact)) {
        deps.writeStderr(formatStaleUsageWarning());
    }

    if (parsed.dryRun) {
        // Emit the full multi-file bundle keyed by gist filename so the dry-run
        // shows exactly what would be published (manifest + every part).
        const byFile = Object.fromEntries(bundle.files.map((file) => [file.name, file.content]));
        deps.writeStdout(`${prettyPrint(byFile)}\n`);
        return;
    }

    deps.writeStderr(
        `${
            formatSharePreview(artifact, {
                public: parsed.public,
                ...(redactedNarration ? { narrationRules: redactedNarration.rules } : {}),
            })
        }\n`,
    );

    if (!parsed.yes) {
        const visibility = parsed.public ? "public" : "secret/unlisted";
        deps.writeStderr(`Re-run with --yes to publish this ${visibility} Gist.\n`);
        deps.setExitCode(2);
        return;
    }

    let ref: GistRef;
    try {
        ref = await deps.publish({
            bundle,
            public: parsed.public,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        deps.writeStderr(`axctl share: ${message}\n`);
        deps.setExitCode(1);
        return;
    }

    deps.writeStdout(`${formatShareSuccess(ref)}\n`);
    if (parsed.open) await deps.open(ref);
}

const SharePlatformLayer = Layer.mergeAll(BunFileSystem.layer, BunPath.layer);

const liveShareDeps: ShareCommandDeps = {
    exportArtifact: (sessionId, axVersion) =>
        Effect.runPromise(
            exportSessionShare(sessionId, axVersion).pipe(
                catchDbErrorAndExit("axctl share"),
                // `ax share` is declared runtime "none" - it must never open a
                // live database connection. `exporter.ts` reads through the
                // DuckDB cache, so only CacheRead is needed here.
                Effect.provide(CacheReadLive),
                Effect.scoped,
            ),
        ),
    locateTranscript: (sessionId) =>
        Effect.runPromise(
            locateShareTranscript(sessionId).pipe(
                // `locateShareTranscript` needs CacheRead (the `raw_file` hint
                // off the published snapshot) + the filesystem, never a live
                // database connection - see recover.ts's own R-channel comment.
                Effect.provide(Layer.merge(CacheReadLive, SharePlatformLayer)),
                Effect.scoped,
            ),
        ),
    ingestSession: (hit) =>
        Effect.runPromise(
            ingestShareTranscript(hit).pipe(
                // The ingest pipeline needs the stage registry on top of the
                // app services - same runtime layer `ax ingest` runs under.
                Effect.provide(IngestRuntimeLayer),
                Effect.scoped,
            ),
        ),
    publish: (input) => Effect.runPromise(createSessionGist(input)),
    loadNarration: loadLocalNarration,
    open: openShareUrl,
    writeStdout: (text) => {
        process.stdout.write(text);
    },
    writeStderr: (text) => {
        process.stderr.write(text);
    },
    setExitCode: (code) => {
        process.exitCode = code;
    },
    clearExitCode: () => {
        process.exitCode = 0;
    },
};

export async function cmdShare(args: string[]): Promise<void> {
    await cmdShareWithDeps(args, liveShareDeps);
}
