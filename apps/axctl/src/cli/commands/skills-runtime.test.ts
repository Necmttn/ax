import { describe, expect, test } from "bun:test";
import { skillsRuntime } from "./skills.ts";
import {
    entryRuntime,
    resolveRuntime,
    routeRuntime,
    type DbConditionalRuntime,
} from "./manifest.ts";

describe("skills audit runtime", () => {
    const declaration = entryRuntime(skillsRuntime.skills!) as DbConditionalRuntime;

    test("declares audit as a passive snapshot read", () => {
        expect(resolveRuntime(declaration, ["skills", "audit"])).toBe("snapshot");
        expect(resolveRuntime(declaration, ["skills", "bloat"])).toBe("cache");
        expect(resolveRuntime(declaration, ["skills", "receipt"])).toBe("none");
    });

    test("routes snapshot and cache reads through the same cache runtime", () => {
        expect(routeRuntime("snapshot")).toEqual({ kind: "cache", autoIngest: false });
        expect(routeRuntime("cache")).toEqual({ kind: "cache", autoIngest: true });
    });

    test("preserves the ingest and no-store routes", () => {
        expect(routeRuntime("ingest")).toEqual({ kind: "ingest" });
        expect(routeRuntime("none")).toEqual({ kind: "none" });
    });
});
