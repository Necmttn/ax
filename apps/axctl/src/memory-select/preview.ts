// ============================================================================
// Memory selection POC - the preview use case behind `ax context memory`.
//
// An explicit preview only: it prints (and optionally writes) packets. It does
// not inject into a session, does not touch hook config, and writes no
// judgment. Hosted evaluation happens ONLY when the caller names the `jev`
// method, and private snapshot text needs a second, separate consent.
// ============================================================================
import { Effect, FileSystem, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/unstable/http";
import type { CacheRead, CacheReadError } from "@ax/lib/duckdb/seam";
import { type JevClient, JevClientLive } from "./jev-client.ts";
import {
    InvalidSelectionRequest,
    type MemoryPacket,
    SELECTION_METHODS,
    type SelectionMethod,
    type SelectionRequest,
    SelectionRequestSchema,
} from "./model.ts";
import { selectMemory, selectMemoryLocal } from "./select.ts";
import { buildSnapshotCandidates } from "./snapshot-candidates.ts";

export interface PreviewInput {
    readonly task: string | undefined;
    readonly repository: string | undefined;
    readonly files: readonly string[];
    readonly asOf: string | undefined;
    readonly candidatesFile: string | undefined;
    readonly fromSnapshot: boolean;
    readonly methods: readonly SelectionMethod[];
    readonly allowPrivateUpload: boolean;
}

export interface PreviewResult {
    readonly kind: "ax.memory_selection_preview";
    readonly experiment: true;
    readonly candidate_source: "file" | "snapshot";
    readonly candidate_count: number;
    readonly resolved_files: readonly string[];
    readonly foreign_files: readonly string[];
    readonly packets: readonly MemoryPacket[];
}

export function parseMethods(raw: string): readonly SelectionMethod[] | string {
    const names = raw.split(",").map((name) => name.trim()).filter(Boolean);
    const unknown = names.filter((name) => !(SELECTION_METHODS as readonly string[]).includes(name));
    if (unknown.length > 0) return `unknown method: ${unknown.join(", ")} (known: ${SELECTION_METHODS.join(", ")})`;
    if (names.length === 0) return "no method given";
    return Array.from(new Set(names)) as SelectionMethod[];
}

export const JevClientDefault: Layer.Layer<JevClient> = JevClientLive.pipe(Layer.provide(FetchHttpClient.layer));

const decodeRequest = Schema.decodeUnknownEffect(SelectionRequestSchema);

const invalid = (message: string) => new InvalidSelectionRequest({ message });

export const runPreview = (
    input: PreviewInput,
    jevLayer: Layer.Layer<JevClient> = JevClientDefault,
): Effect.Effect<PreviewResult, InvalidSelectionRequest | CacheReadError, CacheRead | FileSystem.FileSystem> =>
    Effect.gen(function* () {
        if (Boolean(input.candidatesFile) === input.fromSnapshot) {
            return yield* invalid("give exactly one of --candidates-file or --from-snapshot");
        }
        const wantsJev = input.methods.includes("jev");
        if (wantsJev && input.fromSnapshot && !input.allowPrivateUpload) {
            return yield* invalid(
                "the jev method sends candidate text to a hosted API, and --from-snapshot reads your private history; "
                + "add --allow-private-upload to consent, or run the local methods only",
            );
        }

        let request: SelectionRequest;
        let resolved_files: readonly string[] = [];
        let foreign_files: readonly string[] = [];
        if (input.candidatesFile) {
            const fs = yield* FileSystem.FileSystem;
            const text = yield* fs.readFileString(input.candidatesFile).pipe(
                Effect.mapError(() => invalid(`cannot read ${input.candidatesFile}`)),
            );
            const json = yield* Effect.try({
                try: () => JSON.parse(text) as unknown,
                catch: () => invalid(`${input.candidatesFile} is not JSON`),
            });
            const decoded = yield* decodeRequest(json).pipe(
                Effect.mapError((error) => invalid(`${input.candidatesFile} does not match the request schema: ${error.message}`)),
            );
            // Flags override the file, so one candidate file can serve several tasks.
            request = {
                ...decoded,
                task: input.task ?? decoded.task,
                repository: input.repository ?? decoded.repository,
                files: input.files.length > 0 ? input.files : decoded.files,
                as_of: input.asOf ?? decoded.as_of ?? null,
            };
        } else {
            if (!input.task || !input.repository) {
                return yield* invalid("--from-snapshot needs --task and --repository");
            }
            const built = yield* buildSnapshotCandidates({
                task: input.task,
                repository: input.repository,
                files: input.files,
                as_of: input.asOf ?? null,
            });
            request = built.request;
            resolved_files = built.resolved_files;
            foreign_files = built.foreign_files;
        }

        // A snapshot lookup can honestly return fewer than the 10-candidate
        // floor; a hand-made candidate file cannot.
        const options = { allowFewCandidates: input.fromSnapshot };
        const packets = wantsJev
            ? yield* selectMemory(request, input.methods, options).pipe(Effect.provide(jevLayer))
            : yield* selectMemoryLocal(request, input.methods.filter((m) => m !== "jev"), options);
        return {
            kind: "ax.memory_selection_preview",
            experiment: true,
            candidate_source: input.fromSnapshot ? "snapshot" : "file",
            candidate_count: request.candidates.length,
            resolved_files,
            foreign_files,
            packets,
        };
    });
