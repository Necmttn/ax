import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { selectMemoryLocal } from "../select.ts";
import { renderReviewPacket } from "./compare.ts";
import { EVAL_TASKS, taskRequest } from "./fixtures.ts";
import {
    blindTasks,
    decodeReviewResults,
    renderHumanReviewMarkdown,
    renderReviewHtml,
    REVIEW_SEED,
    reviewAgreement,
    reviewKey,
    type ReviewResults,
    scoreReview,
} from "./review-html.ts";

const tasks = EVAL_TASKS.filter((t) => t.id === "e01" || t.id === "e17");

const buildPackets = async () =>
    new Map(await Promise.all(tasks.map(async (t) =>
        [t.id, await Effect.runPromise(selectMemoryLocal(taskRequest(t), ["existing", "baseline"]))] as const)));

describe("human blind review page", () => {
    test("the page names no method and no fixture id, and its letters match review-packet.md", async () => {
        const packets = await buildPackets();
        const html = renderReviewHtml(blindTasks(tasks, packets, REVIEW_SEED), REVIEW_SEED);
        expect(html).not.toMatch(/existing|baseline|jev|synthetic:|trap-|stale-|apps-/);
        expect(html).toContain('"id":"e01"');
        expect(reviewKey(tasks, packets, REVIEW_SEED)).toEqual(renderReviewPacket(tasks, packets, REVIEW_SEED).key);
    });

    test("scores saved marks per method, counting only what the reviewer marked", async () => {
        const packets = await buildPackets();
        const key = reviewKey(tasks, packets, REVIEW_SEED);
        const e01 = Object.entries(key.e01!);
        const existingLetter = e01.find(([, m]) => m === "existing")![0];
        const baselineLetter = e01.find(([, m]) => m === "baseline")![0];
        const existingItems = packets.get("e01")!.find((p) => p.method === "existing")!.items;
        expect(existingItems.length).toBe(3);
        const results: ReviewResults = {
            v: 1,
            seed: REVIEW_SEED,
            reviewer: "test",
            tasks: {
                e01: {
                    // existing shows ing-roles (useful) + two harmful items; mark the first helpful, one scope-wrong.
                    [existingLetter]: { missing: "n", items: existingItems.map((item, i) => item.candidate_id === "ing-roles" ? { helps: "y", scope: "y", meaning: "y" } : i === 1 ? { helps: "n", scope: "n" } : {}) },
                    [baselineLetter]: { missing: "n", items: [{ helps: "y", scope: "y", meaning: "y" }] },
                },
            },
        };
        const summary = scoreReview(results, key, tasks, packets);
        const existing = summary.methods.find((m) => m.method === "existing")!;
        expect(existing.items_total).toBe(3);
        expect(existing.items_marked).toBe(2);
        expect(existing.helpful_items).toBe(1);
        expect(existing.scope_wrong_items).toBe(1);
        expect(existing.agrees_with_agent_label).toBe(2);
        expect(existing.packets_with_helpful_item).toBe(1);
        const baseline = summary.methods.find((m) => m.method === "baseline")!;
        expect(baseline.helpful_items).toBe(1);
        expect(summary.tasks_touched).toBe(1);
        expect(summary.tasks_with_any_helpful).toBe(1);
        const md = renderHumanReviewMarkdown(summary, results);
        expect(md).toContain("| Helpful items (human precision) | 50% (1/2) | 100% (1/1) |");
    });

    test("a malformed results file is rejected, not scored", async () => {
        const bad = await Effect.runPromise(decodeReviewResults({ v: 1, seed: 1, tasks: { e01: { A: { missing: "maybe", items: [] } } } }).pipe(Effect.result));
        expect(bad._tag).toBe("Failure");
    });

    test("agreement between two reviews counts only items both marked", () => {
        const mk = (helps: readonly ("y" | "n")[], missing: "y" | "n" = "n"): ReviewResults => ({
            v: 1, seed: 1, tasks: { e01: { A: { missing, items: helps.map((h) => ({ helps: h })) } } },
        });
        const same = reviewAgreement(mk(["y", "n", "y"]), mk(["y", "n", "y"]));
        expect(same.items_both_marked).toBe(3);
        expect(same.helps_agree).toBe(3);
        expect(same.helps_kappa).toBe(1);
        expect(same.missing_agree).toBe(1);
        const half = reviewAgreement(mk(["y", "n", "y", "n"]), mk(["y", "y", "n", "n"], "y"));
        expect(half.helps_agree).toBe(2);
        expect(half.helps_kappa).toBe(0);
        expect(half.missing_agree).toBe(0);
        expect(reviewAgreement(mk([]), mk([])).helps_kappa).toBeNull();
    });
});
