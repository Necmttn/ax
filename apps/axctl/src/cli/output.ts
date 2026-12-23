/**
 * Shared CLI output helpers used across axctl subcommands.
 */
import { Effect } from "effect";
import type { CacheReadError } from "@ax/lib/duckdb/seam";

export type OutputMode = "json" | "text";
export type ConfiguredOutputMode = "auto" | OutputMode;

/** Resolve CLI output without reading process state. */
export function resolveOutputMode(input: {
    readonly json: boolean;
    readonly configuredMode: string | undefined;
    readonly stdoutIsTTY: boolean | undefined;
}): OutputMode {
    if (input.json) return "json";

    const configuredMode = input.configuredMode ?? "auto";
    if (configuredMode !== "auto" && configuredMode !== "json" && configuredMode !== "text") {
        throw new Error(`Invalid AX_OUTPUT value "${configuredMode}". Use auto, json, or text.`);
    }
    if (configuredMode !== "auto") return configuredMode;
    return input.stdoutIsTTY === true ? "text" : "json";
}

/** Detect whether CLI output uses JSON. Environment values are read per call. */
export function wantsJson(args: readonly string[]): boolean {
    return resolveOutputMode({
        json: args.includes("--json"),
        configuredMode: process.env.AX_OUTPUT,
        stdoutIsTTY: process.stdout.isTTY,
    }) === "json";
}

/** Typed-flag variant for command handlers. */
export const wantsJsonFlag = (json: boolean): boolean =>
    resolveOutputMode({
        json,
        configuredMode: process.env.AX_OUTPUT,
        stdoutIsTTY: process.stdout.isTTY,
    }) === "json";

/**
 * Pipe helper: catch a DbError, write the error message to stderr, and exit.
 *
 * Usage:
 *   yield* someEffect.pipe(catchDbErrorAndExit("axctl my-cmd"));
 */
export const catchDbErrorAndExit =
    (prefix: string) =>
    <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<A, never, R> =>
        eff.pipe(
            Effect.catch((e: E) =>
                Effect.promise(async () => {
                    const message = e instanceof Error ? e.message : String(e);
                    process.stderr.write(`${prefix}: DB error - ${message}\n`);
                    process.exit(1);
                }),
            ),
        ) as Effect.Effect<A, never, R>;

/**
 * Write a JSON payload to stdout, resolving only once the underlying stream
 * has flushed those bytes - not merely queued them. `console.log`/a bare
 * `process.stdout.write(...)` return before a slow downstream reader (e.g.
 * `| jq`) drains the pipe; if the process exits right after, the write can
 * be truncated mid-stream (#688). `Writable#write`'s callback is the stable
 * Node/Bun-compatible completion signal - it fires only once this chunk has
 * been handled, including any backpressure wait - so awaiting it is enough.
 * Never ends/closes stdout.
 */
export function writeJsonStdout(json: string): Promise<void> {
    return new Promise((resolve, reject) => {
        process.stdout.write(`${json}\n`, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

/** Print one query result as JSON and wait until stdout accepts it. */
export function printQueryJson(value: unknown): Promise<void> {
    const json = JSON.stringify(value, null, process.stdout.isTTY === true ? 2 : undefined);
    if (json === undefined) return Promise.reject(new TypeError("Query result is not JSON serializable"));
    return writeJsonStdout(json);
}

/** Report a typed DuckDB cache read failure at a CLI handler boundary. */
export const catchCacheReadErrorAndExit =
    (prefix: string) =>
    <A, R>(eff: Effect.Effect<A, CacheReadError, R>): Effect.Effect<A, never, R> =>
        eff.pipe(
            Effect.catch((error) =>
                stderrExit(`${prefix}: cache error - ${error.message}\n`, 1),
            ),
        );

/**
 * Write `message` to stderr and terminate the process with `code`.
 *
 * `process.exit` returns `never`, so this slot composes anywhere an Effect of
 * any success type is expected (e.g. inside `Effect.catchTag` fallbacks).
 * Mirrors the exit shape of {@link catchDbErrorAndExit}.
 */
export const stderrExit = (message: string, code: number): Effect.Effect<never> =>
    Effect.promise<never>(async () => {
        process.stderr.write(message);
        return process.exit(code);
    });
