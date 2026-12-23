// Extracted from cli/index.ts (Phase 2 CLI split)
import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/unstable/cli";
import { prettyPrint } from "@ax/lib/json";
import { buildFileContextPack } from "../../context/file-context-pack.ts";
import { parseMethods, runPreview } from "../../memory-select/preview.ts";
import { renderPacketReport } from "../../memory-select/render.ts";
import type { RuntimeManifest } from "./manifest.ts";
import { fail, jsonFlag, optionValue, parseFileHints } from "./shared.ts";

const contextFileCommand = Command.make(
    "file",
    {
        query: Argument.string("query").pipe(Argument.variadic({ min: 1 })),
        files: Flag.string("files").pipe(Flag.optional),
        json: jsonFlag,
    },
    ({ query, files, json }) =>
        Effect.gen(function* () {
            const pack = yield* buildFileContextPack({
                q: query.join(" "),
                files: parseFileHints(files),
            });
            if (json) {
                console.log(prettyPrint(pack));
                return;
            }
            console.log(pack.ai_context);
            console.log("");
            console.log("Graph inspection query:");
            console.log(pack.graph_inspection_query);
        }),
).pipe(Command.withDescription("Build graph-derived file context for an agent task"));

// EXPERIMENT (Jev memory-selection POC). An explicit preview: prints packets,
// injects nothing, writes no judgment. The local methods never open a network
// connection; `--methods=...,jev` is the opt-in to hosted evaluation.
const contextMemoryCommand = Command.make(
    "memory",
    {
        task: Flag.string("task").pipe(Flag.optional),
        repository: Flag.string("repository").pipe(Flag.optional),
        files: Flag.string("files").pipe(Flag.optional),
        asOf: Flag.string("as-of").pipe(Flag.optional),
        candidatesFile: Flag.string("candidates-file").pipe(Flag.optional),
        fromSnapshot: Flag.boolean("from-snapshot").pipe(Flag.withDefault(false)),
        methods: Flag.string("methods").pipe(Flag.withDefault("existing,baseline")),
        allowPrivateUpload: Flag.boolean("allow-private-upload").pipe(Flag.withDefault(false)),
        json: jsonFlag,
    },
    ({ task, repository, files, asOf, candidatesFile, fromSnapshot, methods, allowPrivateUpload, json }) =>
        Effect.gen(function* () {
            const parsed = parseMethods(methods);
            if (typeof parsed === "string") return fail(parsed);
            const result = yield* runPreview({
                task: optionValue(task),
                repository: optionValue(repository),
                files: parseFileHints(files),
                asOf: optionValue(asOf),
                candidatesFile: optionValue(candidatesFile),
                fromSnapshot,
                methods: parsed,
                allowPrivateUpload,
            }).pipe(Effect.catchTag("InvalidSelectionRequest", (error) => Effect.sync(() => fail(error.message))));
            if (json) {
                console.log(prettyPrint(result));
                return;
            }
            console.log(`memory selection preview (experiment) - ${result.candidate_count} candidates from ${result.candidate_source}`);
            if (result.foreign_files.length > 0) {
                console.log(`dropped at retrieval (other repository): ${result.foreign_files.join(", ")}`);
            }
            for (const packet of result.packets) {
                console.log("");
                console.log(renderPacketReport(packet));
            }
        }),
).pipe(Command.withDescription("Experiment: preview task-specific memory selection (up to three source-backed items, or none)"));

export const contextCommand = Command.make("context").pipe(
    Command.withDescription("Build just-in-time context packs for agents"),
    Command.withSubcommands([contextFileCommand, contextMemoryCommand]),
);

export const contextRuntime: RuntimeManifest = {
    context: { runtime: "cache", hidden: true },
};
