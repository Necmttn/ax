// ============================================================================
// Memory selection POC - the comparison program. Runtime-agnostic: the thin
// entry (scripts/prototypes/jev-memory-poc/run.ts) supplies the Bun layers.
// ============================================================================
import { Effect, FileSystem, Layer, Path } from "effect";
import { JEV_MODEL, type JevClient } from "../jev-client.ts";
import type { InvalidSelectionRequest, MemoryPacket } from "../model.ts";
import { prepareRequest } from "../prepare.ts";
import { JEV_POLICY, selectJev } from "../select-jev.ts";
import { BASELINE_MIN_OVERLAP, selectBaseline, selectExisting } from "../select-local.ts";
import {
    type ComparisonRun,
    type RecordedAnswers,
    recordingJevClient,
    renderComparisonMarkdown,
    renderReviewPacket,
    replayJevClient,
    scoreTask,
} from "./compare.ts";
import { EVAL_TASKS, taskRequest } from "./fixtures.ts";

export interface ComparisonOptions {
    readonly jevMode: "off" | "live" | "replay";
    readonly split: "dev" | "eval" | "all";
    readonly outDir: string;
    /** Required for `live`: the real client. Ignored otherwise. */
    readonly liveJev?: Layer.Layer<JevClient> | undefined;
}

const RECORDING = "jev-recorded-answers.json";
const REVIEW_SEED = 20260918;

export const runComparison = (
    options: ComparisonOptions,
): Effect.Effect<ComparisonRun, InvalidSelectionRequest | Error, FileSystem.FileSystem | Path.Path> =>
    Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const file = (name: string) => path.join(options.outDir, name);
        yield* fs.makeDirectory(options.outDir, { recursive: true }).pipe(Effect.mapError((e) => new Error(e.message)));

        // `JSON.parse` throws, and a throw inside `Effect.map` is a defect that
        // `Effect.catch` never sees - so a corrupt recording must go through `try`.
        const readJson = <A>(name: string, fallback: A) =>
            fs.readFileString(file(name)).pipe(
                Effect.flatMap((text) => Effect.try({ try: () => JSON.parse(text) as A, catch: () => new Error(`${name} is not JSON`) })),
                Effect.catch(() => Effect.succeed(fallback)),
            );
        const writeText = (name: string, text: string) =>
            fs.writeFileString(file(name), text).pipe(Effect.mapError((e) => new Error(e.message)));

        const recorded = yield* readJson<RecordedAnswers>(RECORDING, {});
        if (options.jevMode === "replay" && Object.keys(recorded).length === 0) {
            return yield* Effect.fail(new Error(`replay needs ${file(RECORDING)}; run with --jev=live first`));
        }
        if (options.jevMode === "live" && !options.liveJev) {
            return yield* Effect.fail(new Error("live mode needs a JevClient layer"));
        }
        const jevLayer = options.jevMode === "live"
            ? recordingJevClient(recorded).pipe(Layer.provide(options.liveJev!))
            : replayJevClient(recorded);

        const tasks = EVAL_TASKS.filter((task) => options.split === "all" || task.split === options.split);
        const packetsByTask = new Map<string, readonly MemoryPacket[]>();
        // Tasks run one after another so each task's latency is its own, not a
        // queueing artifact of 30 tasks sharing the connection pool.
        for (const task of tasks) {
            const prepared = yield* prepareRequest(taskRequest(task));
            const packets: MemoryPacket[] = [selectExisting(prepared), selectBaseline(prepared)];
            if (options.jevMode !== "off") packets.push(yield* selectJev(prepared).pipe(Effect.provide(jevLayer)));
            // Ablation: the same selectors with the code guards OFF.
            packets.push(selectBaseline(prepared, false));
            if (options.jevMode !== "off") packets.push(yield* selectJev(prepared, false).pipe(Effect.provide(jevLayer)));
            packetsByTask.set(task.id, packets);
            // Flush per task: an interrupted live run keeps every paid answer.
            if (options.jevMode === "live") yield* writeText(RECORDING, `${JSON.stringify(recorded, null, 1)}\n`);
        }

        const outcomes = tasks.flatMap((task) => (packetsByTask.get(task.id) ?? []).map((packet) => scoreTask(task, packet)));
        const jevPackets = [...packetsByTask.values()].flat().filter((p) => p.method === "jev");
        const run: ComparisonRun = {
            generated_at: new Date().toISOString(),
            jev_mode: options.jevMode,
            split: options.split,
            model_requested: options.jevMode === "off" ? null : JEV_MODEL,
            models_answered: [...new Set(jevPackets.flatMap((p) => p.audit.models_answered))].sort(),
            question_version: jevPackets[0]?.audit.question_version ?? null,
            policy: { ...JEV_POLICY, baseline_min_overlap: BASELINE_MIN_OVERLAP },
            outcomes,
        };

        // Only a LIVE run owns `comparison.*`: a replay carries replay latency and a
        // local run has no jev column, so neither may overwrite the live record.
        const mode = options.jevMode === "live" ? "" : options.jevMode === "replay" ? ".replay" : ".local";
        const suffix = `${mode}${options.split === "all" ? "" : `.${options.split}`}`;
        yield* writeText(`comparison${suffix}.json`, `${JSON.stringify({ ...run, packets: Object.fromEntries(packetsByTask) }, null, 1)}\n`);
        yield* writeText(`comparison${suffix}.md`, `${renderComparisonMarkdown(run, tasks)}\n`);
        // Only a live run owns the review packet. A replay serves ONE recorded
        // answer per request, and Jev answers vary between identical calls, so
        // a replay can select differently from the live run it came from.
        if (options.split !== "dev" && options.jevMode === "live") {
            const guardedOnly = new Map([...packetsByTask].map(([id, packets]) => [id, packets.filter((p) => p.method === "existing" || p.guards)]));
            const review = renderReviewPacket(tasks.filter((t) => t.split === "eval"), guardedOnly, REVIEW_SEED);
            yield* writeText("review-packet.md", `${review.markdown}\n`);
            yield* writeText("review-key.json", `${JSON.stringify(review.key, null, 1)}\n`);
        }
        return run;
    });
