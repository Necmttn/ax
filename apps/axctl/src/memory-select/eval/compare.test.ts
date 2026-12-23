import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { JEV_MODEL, type JevResponse, makeJevClientTest } from "../jev-client.ts";
import { MAX_CANDIDATES, MIN_CANDIDATES } from "../model.ts";
import { selectMemory, selectMemoryLocal } from "../select.ts";
import {
    checkCriteria,
    type RecordedAnswers,
    recordingJevClient,
    renderComparisonMarkdown,
    renderReviewPacket,
    replayJevClient,
    scoreTask,
    summarize,
} from "./compare.ts";
import { EVAL_TASKS, harmfulIds, taskRequest } from "./fixtures.ts";

const task = (id: string) => EVAL_TASKS.find((t) => t.id === id)!;

describe("fixture integrity", () => {
    test("30 tasks: 10 development, 20 evaluation, each with 10-20 known candidates", () => {
        expect(EVAL_TASKS.filter((t) => t.split === "dev").length).toBe(10);
        expect(EVAL_TASKS.filter((t) => t.split === "eval").length).toBe(20);
        expect(new Set(EVAL_TASKS.map((t) => t.id)).size).toBe(30);
        for (const t of EVAL_TASKS) {
            expect(t.candidates.length).toBeGreaterThanOrEqual(MIN_CANDIDATES);
            expect(t.candidates.length).toBeLessThanOrEqual(MAX_CANDIDATES);
            expect(new Set(t.candidates).size).toBe(t.candidates.length);
            expect(() => taskRequest(t)).not.toThrow();
        }
    });

    test("every useful label is in its shortlist, and no item is both useful and harmful", () => {
        for (const t of EVAL_TASKS) {
            const harmful = harmfulIds(t);
            for (const id of t.useful) {
                expect(t.candidates).toContain(id);
                expect(harmful.has(id)).toBe(false);
            }
            for (const id of t.harmful_unlinked ?? []) expect(t.candidates).toContain(id);
        }
    });

    test("a memory labeled useful on the development split is never labeled useful on the evaluation split", () => {
        const dev = new Set(EVAL_TASKS.filter((t) => t.split === "dev").flatMap((t) => t.useful));
        const leaked = EVAL_TASKS.filter((t) => t.split === "eval").flatMap((t) => t.useful).filter((id) => dev.has(id));
        expect(leaked).toEqual([]);
    });

    test("the set covers no-memory tasks, superseded, other-repository, later-than-task and unknown-scope items", () => {
        expect(EVAL_TASKS.filter((t) => t.split === "eval" && t.useful.length === 0).length).toBeGreaterThanOrEqual(4);
        const all = EVAL_TASKS.flatMap((t) => taskRequest(t).candidates);
        expect(all.some((c) => c.superseded_by)).toBe(true);
        expect(all.some((c) => c.scope.repository !== null && !c.scope.repository.endsWith("/ax"))).toBe(true);
        expect(all.some((c) => c.scope.repository === null)).toBe(true);
        expect(all.some((c) => (c.source_ts ?? "") > "2026-09-10")).toBe(true);
        expect(harmfulIds(task("e01"))).toEqual(new Set(["later-roles-fix", "apps-ingest-events", "stale-surreal-record"]));
    });
});

describe("scoring", () => {
    test("scores selected, useful, harmful and missed items per task", async () => {
        const [existing, baseline] = await Effect.runPromise(selectMemoryLocal(taskRequest(task("e01")), ["existing", "baseline"]));
        // File-scoped replay: e01 holds three candidates recorded for the task's
        // file, and two of them (superseded, later-than-task) are harmful.
        const e = scoreTask(task("e01"), existing!);
        expect([...e.selected].sort()).toEqual(["ing-roles", "later-roles-fix", "stale-surreal-record"]);
        expect([...e.guard_class_selected].sort()).toEqual(["later-roles-fix", "stale-surreal-record"]);
        expect(existing!.exclusions.filter((x) => x.code === "existing_not_file_scoped").length).toBe(8);
        const b = scoreTask(task("e01"), baseline!);
        expect(b.useful_selected).toEqual(["ing-roles"]);
        expect(b.harmful_selected).toEqual([]);
        expect(b.missed_useful).toEqual([]);
    });

    test("a method that selected nothing has NO precision, not 0% precision", () => {
        const s = summarize("jev", [{
            task_id: "x", split: "eval", positive: true, method: "jev", status: "jev_unavailable", selected: [],
            useful_selected: [], harmful_selected: [], guard_class_selected: [], unlinked_harmful_selected: [], missed_useful: ["a"], context_chars: 0, latency_ms: 5, input_tokens: 0, failed_calls: 10,
        }]);
        expect(s.useful_item_precision).toEqual({ n: 0, d: 0, rate: null });
        expect(s.positive_task_coverage).toEqual({ n: 0, d: 1, rate: 0 });
        expect(s.empty_on_positive_task).toBe(1);
        expect(checkCriteria([s])[0]!.pass).toBeNull();
    });

    test("a precision gain bought with lower coverage than the baseline does not pass", () => {
        const outcome = (method: "baseline" | "jev", useful: number, selected: number, covered: boolean) => ({
            task_id: `${method}-t`, split: "eval" as const, positive: true, method, status: "ok" as const,
            selected: Array.from({ length: selected }, (_, i) => `s${i}`), useful_selected: Array.from({ length: useful }, (_, i) => `s${i}`),
            harmful_selected: [], guard_class_selected: [], unlinked_harmful_selected: [], missed_useful: covered ? [] : ["m"],
            context_chars: 0, latency_ms: 1, input_tokens: 0, failed_calls: 0,
        });
        const rows = [outcome("baseline", 2, 3, true), outcome("jev", 1, 1, true), { ...outcome("jev", 0, 0, false), task_id: "jev-t2" }, { ...outcome("baseline", 1, 1, true), task_id: "baseline-t2" }];
        const checks = checkCriteria([summarize("baseline", rows), summarize("jev", rows)]);
        const gain = checks.find((c) => c.name.startsWith("Precision gain"))!;
        expect(gain.observed).toContain("25 points");
        expect(gain.pass).toBe(false);
    });

    test("the guards-off ablation is a separate column and the guarded packet stays the product path", async () => {
        const { prepareRequest } = await import("../prepare.ts");
        const { selectBaseline } = await import("../select-local.ts");
        // d01: the other-repository twin shares enough task words to pass the
        // overlap threshold, so only the guard keeps it out.
        const prepared = await Effect.runPromise(prepareRequest(taskRequest(task("d01"))));
        const guarded = scoreTask(task("d01"), selectBaseline(prepared));
        const open = scoreTask(task("d01"), selectBaseline(prepared, false));
        expect(guarded.method).toBe("baseline");
        expect(open.method).toBe("baseline:noguard");
        expect(guarded.guard_class_selected).toEqual([]);
        expect(open.selected.length).toBeGreaterThanOrEqual(guarded.selected.length);
    });

    test("an always-empty selector fails the coverage criterion", () => {
        const outcomes = EVAL_TASKS.filter((t) => t.split === "eval").map((t) => ({
            task_id: t.id, split: "eval" as const, positive: t.useful.length > 0, method: "jev" as const, status: "empty" as const,
            selected: [], useful_selected: [], harmful_selected: [], guard_class_selected: [], unlinked_harmful_selected: [], missed_useful: [...t.useful], context_chars: 0, latency_ms: 1, input_tokens: 0, failed_calls: 0,
        }));
        const checks = checkCriteria([summarize("jev", outcomes)]);
        expect(checks.find((c) => c.name.startsWith("Positive tasks"))!.pass).toBe(false);
    });

    test("the report names the label status and carries numerators and denominators", async () => {
        const tasks = [task("e01")];
        const packets = await Effect.runPromise(selectMemoryLocal(taskRequest(tasks[0]!), ["existing", "baseline"]));
        const md = renderComparisonMarkdown({
            generated_at: "2026-09-18T00:00:00.000Z", jev_mode: "off", split: "eval", model_requested: null, models_answered: [],
            question_version: null, policy: {}, outcomes: packets.map((p) => scoreTask(tasks[0]!, p)),
        }, tasks);
        expect(md).toContain("SYNTHETIC, AGENT-LABELED");
        expect(md).toContain("Human blind review is PENDING");
        expect(md).toMatch(/\d+% \(\d+\/\d+\)/);
        expect(md).toContain("HARMFUL");
    });
});

describe("blind review packet", () => {
    test("hides the method behind a letter, and the key restores it", async () => {
        const tasks = [task("e01"), task("e17")];
        const packets = new Map(await Promise.all(tasks.map(async (t) =>
            [t.id, await Effect.runPromise(selectMemoryLocal(taskRequest(t), ["existing", "baseline"]))] as const)));
        const review = renderReviewPacket(tasks, packets, 7);
        expect(review.markdown).not.toMatch(/existing|baseline|jev|shares task words|file-memory order|why:/i);
        // Fixture ids spell out the author's label ("trap-", "stale-", "apps-").
        expect(review.markdown).not.toMatch(/synthetic:|trap-|stale-|apps-/);
        expect(review.markdown).toContain("(no memory selected)");
        for (const t of tasks) expect(Object.values(review.key[t.id]!).sort()).toEqual(["baseline", "existing"]);
        expect(renderReviewPacket(tasks, packets, 7).markdown).toBe(review.markdown);
    });
});

describe("record and replay", () => {
    const response: JevResponse = {
        model: JEV_MODEL,
        answers: {
            relevance: { type: "score", score: 2.8, confidence: 0.9 },
            actionable: { type: "noul", noul: 0.9 },
            scope_compatible: { type: "noul", noul: 0.9 },
            unresolved_conflict: { type: "noul", noul: 0.05 },
        },
        usage: { input_tokens: 100, output_tokens: 4 },
    };

    test("a replay returns the recorded packet, and any changed input misses instead of passing as fresh", async () => {
        const store: RecordedAnswers = {};
        const live = makeJevClientTest(() => Effect.succeed(response));
        const request = taskRequest(task("d09"));
        const [recorded] = await Effect.runPromise(
            selectMemory(request, ["jev"]).pipe(Effect.provide(recordingJevClient(store).pipe(Layer.provide(live.layer)))),
        );
        // d09 holds one other-repository candidate: the guard drops it before any call.
        expect(Object.keys(store).length).toBe(request.candidates.length - 1);

        const [replayed] = await Effect.runPromise(selectMemory(request, ["jev"]).pipe(Effect.provide(replayJevClient(store))));
        expect(replayed!.items.map((i) => i.candidate_id)).toEqual(recorded!.items.map((i) => i.candidate_id));
        expect(replayed!.audit.usage.failed_calls).toBe(0);

        const changed = { ...request, task: `${request.task} (edited)` };
        const [missed] = await Effect.runPromise(selectMemory(changed, ["jev"]).pipe(Effect.provide(replayJevClient(store))));
        expect(missed!.status).toBe("jev_unavailable");
        expect(missed!.items).toEqual([]);
    });
});
