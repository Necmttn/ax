import { describe, expect, test } from "bun:test";
import {
    COST_SESSIONS_LEGEND,
    parseCostEventWindow,
    renderCostModelsTable,
    renderCostSessionsTable,
    renderCostSplitTable,
} from "./ax-cost.ts";
import type {
    CostModelsResult,
    CostSessionsResult,
    CostSplitResult,
} from "../../queries/cost-analytics.ts";

describe("renderCostModelsTable", () => {
    test("does not clip large token counts or large costs", () => {
        const result: CostModelsResult = {
            total_cost_usd: 10999.397,
            rows: [
                {
                    model: "claude-opus-4-8",
                    sessions: 502,
                    prompt_tokens: 15_171_682_086,
                    completion_tokens: 48_223_592,
                    cache_read_tokens: 14_781_735_443,
                    cache_create_tokens: 361_331_748,
                    cost_usd: 10_999.397,
                    unpriced: false,
                },
            ],
        };

        const out = renderCostModelsTable(result);

        expect(out).toContain("15,171,682,086");
        expect(out).toContain("14,781,735,443");
        expect(out).toContain("$10999.3970");
        expect(out).not.toContain("14,781,735,4 ");
        expect(out).not.toContain("$10999.397\n");
    });

    test("renders an unknown model as UNPRICED at the rollup seam", () => {
        const result: CostModelsResult = {
            total_cost_usd: 0,
            rows: [{
                model: "unknown-model",
                sessions: 1,
                prompt_tokens: 1_000_000,
                completion_tokens: 0,
                cache_read_tokens: 0,
                cache_create_tokens: 0,
                cost_usd: 0,
                unpriced: true,
            }],
        };

        expect(renderCostModelsTable(result)).toContain("UNPRICED");
    });
});

describe("parseCostEventWindow", () => {
    test("accepts a complete ordered ISO window", () => {
        expect(parseCostEventWindow({
            from: "2026-09-06T16:00:00Z",
            to: "2026-09-16T09:15:49.885969Z",
            days: undefined,
        })).toEqual({
            from: "2026-09-06T16:00:00Z",
            to: "2026-09-16T09:15:49.885969Z",
        });
    });

    test("rejects partial, invalid, unordered, and conflicting windows", () => {
        expect(() => parseCostEventWindow({ from: "2026-09-06T16:00:00Z", to: undefined, days: undefined })).toThrow();
        expect(() => parseCostEventWindow({ from: "invalid", to: "2026-09-16T00:00:00Z", days: undefined })).toThrow();
        expect(() => parseCostEventWindow({ from: "2026-02-30T00:00:00Z", to: "2026-09-16T00:00:00Z", days: undefined })).toThrow();
        expect(() => parseCostEventWindow({ from: "2026-09-16T00:00:00Z", to: "2026-09-16T00:00:00Z", days: undefined })).toThrow();
        expect(() => parseCostEventWindow({ from: "2026-09-06T00:00:00Z", to: "2026-09-16T00:00:00Z", days: 14 })).toThrow();
    });

    test("orders timestamps that differ after milliseconds", () => {
        expect(parseCostEventWindow({
            from: "2026-09-16T09:15:49.885001Z",
            to: "2026-09-16T09:15:49.885969Z",
            days: undefined,
        })).not.toBeNull();
    });
});

describe("renderCostSplitTable", () => {
    test("renders an unknown model cell as UNPRICED", () => {
        const result = {
            rows: [{
                origin: "main",
                model: "unknown-model",
                sessions: 1,
                prompt_tokens: 1_000_000,
                completion_tokens: 0,
                cache_read_tokens: 0,
                cache_create_tokens: 0,
                cost_usd: 0,
                share_pct: 0,
                unpriced: true,
            }],
            totals: {
                sessions: 1,
                prompt_tokens: 1_000_000,
                completion_tokens: 0,
                cache_read_tokens: 0,
                cache_create_tokens: 0,
                cost_usd: 0,
            },
            contentTypes: {
                rows: [],
                totals: { calls: 0, bytes: 0, estTokens: 0 },
            },
        } satisfies CostSplitResult;

        expect(renderCostSplitTable(result)).toContain("UNPRICED");
    });
});

describe("renderCostSessionsTable", () => {
    const result: CostSessionsResult = {
        rows: [
            {
                session_id: "session:`18338926-1b38-4fa2-999b-08aab8f03d64`",
                project: "-Users-frankjames--super",
                model: "claude-fable-5",
                started_at: "2026-07-06T15:25:28",
                cost_usd: 114.9523,
                completion_tokens: 823_193,
                cache_read_tokens: 33_915_145,
            },
        ],
    };

    test("labels token columns as out_tok / cache_tok and strips the session id wrapping", () => {
        const out = renderCostSessionsTable(result);
        const [header] = out.split("\n");

        // Self-documenting headers: the two token columns are no longer the
        // ambiguous "completion" / "cache_read".
        expect(header).toContain("out_tok");
        expect(header).toContain("cache_tok");
        // session: prefix + backtick wrapping stripped to a bare uuid.
        expect(out).toContain("18338926-1b38-4fa2-999b-08aab8f03d64");
        expect(out).not.toContain("session:`");
        // Money + token cells render intact (no clipping).
        expect(out).toContain("$114.9523");
        expect(out).toContain("823,193");
        expect(out).toContain("33,915,145");
    });

    test("legend spells out every money/token column", () => {
        expect(COST_SESSIONS_LEGEND).toContain("cost = est. USD");
        expect(COST_SESSIONS_LEGEND).toContain("out_tok = output");
        expect(COST_SESSIONS_LEGEND).toContain("cache_tok = cache-hit");
    });
});
