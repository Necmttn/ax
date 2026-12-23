import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
    completeAgentAction,
    enqueueAgentAction,
    listAgentActions,
    nextAgentAction,
} from "./queue.ts";

const tmpQueue = (): string => mkdtempSync(join(tmpdir(), "ax-agent-actions-"));

describe("agent action queue", () => {
    test("enqueues an implement-proposal request with an agent prompt", async () => {
        const baseDir = tmpQueue();
        const result = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            title: "Fix broad reruns",
            nowMs: Date.parse("2026-06-18T00:00:00.000Z"),
            baseDir,
        });

        expect(result.deduped).toBe(false);
        expect(result.action.status).toBe("pending");
        expect(result.action.title).toBe("Fix broad reruns");
        expect(result.action.prompt).toContain("ax improve show skill__abc");
        expect(result.action.prompt).toContain(`ax agent-actions complete ${result.action.id}`);

        const listed = await listAgentActions({ status: "pending", baseDir });
        expect(listed.map((item) => item.id)).toEqual([result.action.id]);
    });

    test("dedupes pending proposal requests", async () => {
        const baseDir = tmpQueue();
        const first = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            baseDir,
        });
        const second = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            baseDir,
        });

        expect(second.deduped).toBe(true);
        expect(second.action.id).toBe(first.action.id);
        expect(await listAgentActions({ status: "pending", baseDir })).toHaveLength(1);
    });

    test("claims the oldest pending action and completes it", async () => {
        const baseDir = tmpQueue();
        const first = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            nowMs: Date.parse("2026-06-18T00:00:00.000Z"),
            baseDir,
        });
        await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__def",
            nowMs: Date.parse("2026-06-18T00:01:00.000Z"),
            baseDir,
        });

        const claimed = await nextAgentAction({
            claim: true,
            nowMs: Date.parse("2026-06-18T00:02:00.000Z"),
            baseDir,
        });
        expect(claimed?.id).toBe(first.action.id);
        expect(claimed?.status).toBe("claimed");
        expect(await listAgentActions({ status: "pending", baseDir })).toHaveLength(1);
        expect(await listAgentActions({ status: "claimed", baseDir })).toHaveLength(1);

        const done = await completeAgentAction({
            id: first.action.id,
            status: "done",
            note: "landed",
            nowMs: Date.parse("2026-06-18T00:03:00.000Z"),
            baseDir,
        });
        expect(done?.status).toBe("done");
        expect(done?.note).toBe("landed");
        expect(await listAgentActions({ status: "claimed", baseDir })).toHaveLength(0);
        expect(await listAgentActions({ status: "done", baseDir })).toHaveLength(1);
    });

    test("allows a completed proposal to be queued again as a new receipt", async () => {
        const baseDir = tmpQueue();
        const first = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            nowMs: Date.parse("2026-06-18T00:00:00.000Z"),
            baseDir,
        });
        await completeAgentAction({
            id: first.action.id,
            status: "done",
            nowMs: Date.parse("2026-06-18T00:01:00.000Z"),
            baseDir,
        });

        const second = await enqueueAgentAction({
            kind: "implement_proposal",
            source: "studio",
            proposalSig: "skill__abc",
            nowMs: Date.parse("2026-06-18T00:02:00.000Z"),
            baseDir,
        });

        expect(second.deduped).toBe(false);
        expect(second.action.id).not.toBe(first.action.id);
        expect(await listAgentActions({ status: "pending", baseDir })).toHaveLength(1);
        expect(await listAgentActions({ status: "done", baseDir })).toHaveLength(1);
    });
});
