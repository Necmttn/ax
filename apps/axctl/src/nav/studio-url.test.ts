import { describe, expect, test } from "bun:test";
import { resolveStudioBaseUrl } from "./studio-url.ts";

describe("resolveStudioBaseUrl", () => {
    test("uses the active serve pidfile port when the process is alive", async () => {
        const url = await resolveStudioBaseUrl({
            readPidfile: async () => ({ pid: 1234, port: 4567 }),
            isPidAlive: () => true,
            probePort: async () => ({ kind: "ax", version: "0.0.0", liveIngest: true }),
        });
        expect(url).toBe("http://localhost:4567/");
    });

    test("falls back to the default local Studio URL without a pidfile", async () => {
        const url = await resolveStudioBaseUrl({
            readPidfile: async () => null,
        });
        expect(url).toBe("http://localhost:1738/");
    });

    test("falls back when the pidfile port does not answer as ax", async () => {
        const url = await resolveStudioBaseUrl({
            readPidfile: async () => ({ pid: 1234, port: 4567 }),
            isPidAlive: () => true,
            probePort: async () => ({ kind: "foreign" }),
        });
        expect(url).toBe("http://localhost:1738/");
    });

    test("falls back to the default local Studio URL when the pidfile process is stale", async () => {
        const url = await resolveStudioBaseUrl({
            readPidfile: async () => ({ pid: 1234, port: 4567 }),
            isPidAlive: () => false,
        });
        expect(url).toBe("http://localhost:1738/");
    });
});
