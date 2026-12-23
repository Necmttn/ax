import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { describe, expect, it } from "bun:test";
import { Effect, FileSystem, Layer, PlatformError, Schema } from "effect";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    __testDiscoverClaudeSubagents,
    SubagentsKey,
    subagentsStage,
} from "./derive-claude-subagents.ts";

const BunFsLayer = Layer.merge(BunFileSystem.layer, BunPath.layer);

const discover = (root: string) =>
    Effect.runPromise(__testDiscoverClaudeSubagents(root).pipe(Effect.provide(BunFsLayer)));

describe("subagentsStage", () => {
    it("declares the canonical key/deps/tags", () => {
        expect(Schema.decodeUnknownSync(SubagentsKey)("subagents")).toBe("subagents");
        expect(subagentsStage.meta.key).toBe("subagents");
        expect(subagentsStage.meta.deps).toEqual(["claude", "codex"]);
        expect(subagentsStage.meta.tags).toEqual(["derive"]);
    });

    it("accepts a missing optional transcript root", async () => {
        const base = await mkdtemp(join(tmpdir(), "ax-subagent-missing-root-"));
        expect(await discover(join(base, "missing"))).toEqual([]);
    });

    it("reports a regular file transcript root", async () => {
        const base = await mkdtemp(join(tmpdir(), "ax-subagent-file-root-"));
        const root = join(base, "not-a-directory");
        await writeFile(root, "data");

        const error = await Effect.runPromise(
            Effect.flip(__testDiscoverClaudeSubagents(root).pipe(Effect.provide(BunFsLayer))),
        );
        expect(error.reason._tag).not.toBe("NotFound");
    });

    it("skips regular project entries while finding child transcripts", async () => {
        const base = await mkdtemp(join(tmpdir(), "ax-subagent-file-entry-"));
        const root = join(base, "projects");
        const childDir = join(root, "project", "parent", "subagents");
        await mkdir(childDir, { recursive: true });
        await writeFile(join(root, ".DS_Store"), "metadata");
        await writeFile(join(childDir, "agent-child.jsonl"), `${JSON.stringify({
            agentId: "child",
            sessionId: "parent",
            timestamp: "2026-09-16T00:00:00.000Z",
        })}\n`);

        await expect(discover(root)).resolves.toEqual([expect.objectContaining({
            agentId: "child",
            parentSessionId: "parent",
            subagentSessionId: "claude-subagent-child",
        })]);
    });

    it("reports a directory read permission failure", async () => {
        const error = PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "readDirectory",
            pathOrDescriptor: "/unreadable",
        });
        const fileSystem = FileSystem.layerNoop({
            readDirectory: () => Effect.fail(error),
        });

        await expect(Effect.runPromise(
            Effect.flip(__testDiscoverClaudeSubagents("/unreadable").pipe(
                Effect.provide(Layer.merge(fileSystem, BunPath.layer)),
            )),
        )).resolves.toEqual(error);
    });
});
