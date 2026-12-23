// ============================================================================
// Memory selection POC - the one facade every surface calls: prepare once,
// then run the asked methods over the SAME prepared request.
// ============================================================================
import { Effect } from "effect";
import type { JevClient } from "./jev-client.ts";
import type { InvalidSelectionRequest, MemoryPacket, SelectionMethod, SelectionRequest } from "./model.ts";
import { type PrepareOptions, prepareRequest } from "./prepare.ts";
import { selectJev } from "./select-jev.ts";
import { selectBaseline, selectExisting } from "./select-local.ts";

/** Local methods only: no `JevClient` in the requirements, so a caller that
 *  never asked for hosted evaluation cannot reach the network by accident. */
export const selectMemoryLocal = (
    request: SelectionRequest,
    methods: readonly Exclude<SelectionMethod, "jev">[],
    options?: PrepareOptions,
): Effect.Effect<readonly MemoryPacket[], InvalidSelectionRequest> =>
    Effect.gen(function* () {
        const prepared = yield* prepareRequest(request, options);
        return methods.map((method) => (method === "existing" ? selectExisting(prepared) : selectBaseline(prepared)));
    });

export const selectMemory = (
    request: SelectionRequest,
    methods: readonly SelectionMethod[],
    options?: PrepareOptions,
): Effect.Effect<readonly MemoryPacket[], InvalidSelectionRequest, JevClient> =>
    Effect.gen(function* () {
        const prepared = yield* prepareRequest(request, options);
        const packets: MemoryPacket[] = [];
        for (const method of methods) {
            if (method === "existing") packets.push(selectExisting(prepared));
            else if (method === "baseline") packets.push(selectBaseline(prepared));
            else packets.push(yield* selectJev(prepared));
        }
        return packets;
    });
