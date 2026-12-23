import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { InspectTrajectoryRecordDto } from "@ax/lib/shared/dashboard-types";
import {
    TrajectoryMap,
    trajectoryAxisTicks,
    trajectoryEventMarkers,
    trajectoryLaneCounts,
    trajectoryPlayheadMs,
    trajectoryTimeBounds,
} from "./trajectory-map.tsx";

const record = (
    id: string,
    kind: InspectTrajectoryRecordDto["kind"],
    started_at: string,
    partial: Partial<InspectTrajectoryRecordDto> = {},
): InspectTrajectoryRecordDto => ({
    id,
    kind,
    seq: 1,
    started_at,
    duration_ms: null,
    title: id,
    ...partial,
});

const highlights = {
    started_at: "2026-08-24T06:00:00.000Z",
    ended_at: "2026-08-24T06:01:00.000Z",
    duration_ms: 60_000,
    model: null,
    project: null,
    repository: null,
    turns: 2,
    user_turns: 1,
    assistant_turns: 1,
    tool_calls: 1,
    tool_errors: 0,
    files_changed: 0,
    skills_used: 0,
    corrections: 0,
    interruptions: 0,
    cost_usd: null,
    estimated_tokens: null,
    event_counts: {
        decision: 0,
        tool_call: 0,
        file_edit: 0,
        skill_invocation: 0,
        failure: 0,
        correction: 0,
        checkpoint: 0,
        outcome: 0,
    },
} as const;

test("trajectoryTimeBounds uses the session clock and stored tool end", () => {
    const bounds = trajectoryTimeBounds([
        record("input", "input", "2026-08-24T06:00:05.000Z"),
        record("tool", "tool", "2026-08-24T06:00:20.000Z", { duration_ms: 4_000 }),
    ], { highlights, events: [], segments: [] });
    expect(bounds).toEqual({
        startMs: Date.parse("2026-08-24T06:00:00.000Z"),
        endMs: Date.parse("2026-08-24T06:01:00.000Z"),
        durationMs: 60_000,
    });
});

test("trajectoryEventMarkers keeps compaction at its own source time", () => {
    const markers = trajectoryEventMarkers({
        events: [{
            kind: "failure",
            ts: "2026-08-24T06:00:20.000Z",
            seq: 4,
            title: "test failed",
            refs: [],
        }],
        segments: [{
            id: "seg-2",
            index: 1,
            title: "context compacted",
            boundary: "compaction",
            start_seq: 8,
            end_seq: 9,
            started_at: "2026-08-24T06:00:40.000Z",
            ended_at: null,
            duration_ms: null,
            rollup: {
                tool_calls: 0, file_edits: 0, files: 0, failures: 1, recovered: 0,
                skills: 0, decisions: 0, checkpoints: 0, corrections: 0,
            },
            event_count: 1,
        }],
    });
    expect(markers.map((marker) => [marker.tone, marker.started_at])).toEqual([
        ["failure", "2026-08-24T06:00:20.000Z"],
        ["compaction", "2026-08-24T06:00:40.000Z"],
    ]);
});

test("trajectoryLaneCounts totals each lane independently", () => {
    const counts = trajectoryLaneCounts([
        record("a", "input", "2026-08-24T06:00:01.000Z"),
        record("b", "input", "2026-08-24T06:00:02.000Z"),
        record("c", "model", "2026-08-24T06:00:03.000Z"),
        record("d", "tool", "2026-08-24T06:00:04.000Z", { duration_ms: 500 }),
    ], [
        { id: "e", started_at: "2026-08-24T06:00:05.000Z", seq: 9, tone: "failure", title: "boom" },
    ]);
    expect(counts).toEqual({ input: 2, model: 1, tool: 1, events: 1 });
});

test("trajectoryAxisTicks walks real clock time, labelling only the ends and midpoint", () => {
    const bounds = { startMs: 1_000, endMs: 5_000, durationMs: 4_000 };
    expect(trajectoryAxisTicks(bounds)).toEqual([
        { pct: 0, ms: 1_000, labelled: true },
        { pct: 25, ms: 2_000, labelled: false },
        { pct: 50, ms: 3_000, labelled: true },
        { pct: 75, ms: 4_000, labelled: false },
        { pct: 100, ms: 5_000, labelled: true },
    ]);
});

describe("trajectoryPlayheadMs", () => {
    const records = [
        record("input", "input", "2026-08-24T06:00:05.000Z", { seq: 1 }),
        record("tool-a", "tool", "2026-08-24T06:00:30.000Z", { seq: 4, duration_ms: 900 }),
        record("tool-b", "tool", "2026-08-24T06:00:20.000Z", { seq: 4, duration_ms: 900 }),
    ];

    test("takes the earliest real time among the active turn's records", () => {
        expect(trajectoryPlayheadMs(records, [], 4)).toBe(Date.parse("2026-08-24T06:00:20.000Z"));
    });

    test("falls back to an event marker on the active turn", () => {
        const marker = {
            id: "m", started_at: "2026-08-24T06:00:40.000Z", seq: 7,
            tone: "compaction", title: "context compacted",
        } as const;
        expect(trajectoryPlayheadMs(records, [marker], 7)).toBe(Date.parse("2026-08-24T06:00:40.000Z"));
    });

    test("is null when the active turn has nothing on the map", () => {
        expect(trajectoryPlayheadMs(records, [], 99)).toBeNull();
        expect(trajectoryPlayheadMs(records, [], null)).toBeNull();
    });
});

describe("TrajectoryMap", () => {
    const threeRecords = [
        record("input", "input", "2026-08-24T06:00:05.000Z", { seq: 1 }),
        record("model", "model", "2026-08-24T06:00:10.000Z", { seq: 2 }),
        record("tool", "tool", "2026-08-24T06:00:20.000Z", { seq: 3, duration_ms: 4_000 }),
    ];

    test("renders independent input, model, and timed tool records", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={2}
                children={[]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        expect(html).toContain("trajectory-record-input is-point");
        expect(html).toContain("trajectory-record-model is-point is-active");
        expect(html).toContain("trajectory-record-tool");
        expect(html).toContain("3 records · 1m 0s");
        expect(html).not.toContain("trajectory-map-key");
    });

    test("keeps one button per record and per event marker - nothing merged away", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={null}
                children={[]}
                timeline={{
                    highlights,
                    events: [
                        { kind: "failure", ts: "2026-08-24T06:00:22.000Z", seq: 4, title: "test failed", refs: [] },
                        { kind: "correction", ts: "2026-08-24T06:00:31.000Z", seq: 5, title: "no, redo it", refs: [] },
                    ],
                    segments: [],
                }}
            />,
        );
        expect(html.match(/<button/g)).toHaveLength(5);
        expect(html).toContain("5 records · 1m 0s");
        expect(html).toContain("tone-failure");
        expect(html).toContain("tone-correction");
    });

    test("carries lane identity in the label gutter with per-lane counts", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={null}
                children={[]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        expect(html).toContain('data-lane="input"');
        expect(html).toContain('data-lane="model"');
        expect(html).toContain('data-lane="tool"');
        expect(html).toContain('data-lane="events"');
        expect(html.match(/trajectory-swatch/g)).toHaveLength(4);
        // input 1 / model 1 / tools 1 / events 0
        expect(html).toContain("<b>0</b>");
    });

    test("draws a real-time axis and a playhead at the active turn's clock", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={3}
                children={[]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        // Five ruler hairlines, three labelled axis stops.
        expect(html.match(/trajectory-tick/g)).toHaveLength(5);
        expect(html.match(/<time/g)).toHaveLength(3);
        // 06:00:20 of a 06:00:00 -> 06:01:00 window is one third along.
        expect(html).toContain("trajectory-playhead");
        expect(html).toContain("--trajectory-left:33.33333333333333%");
    });

    test("omits the playhead when the active turn has no record", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={99}
                children={[]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        expect(html).not.toContain("trajectory-playhead");
    });

    test("labels a record with its clock, duration, and error state", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={[record("tool", "tool", "2026-08-24T06:00:20.250Z", {
                    seq: 3, duration_ms: 21, title: "turn 3 | tool: Bash", status: "error",
                })]}
                activeSeq={null}
                children={[]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        expect(html).toContain("turn 3 · tool: Bash");
        expect(html).toContain(".250 · 21 ms · error");
    });

    test("marks a record that spawned a subagent", () => {
        const html = renderToStaticMarkup(
            <TrajectoryMap
                records={threeRecords}
                activeSeq={null}
                children={[{ anchor_turn_seq: 3 } as never]}
                timeline={{ highlights, events: [], segments: [] }}
            />,
        );
        expect(html).toContain("has-spawn");
        expect(html).toContain("spawned a subagent");
    });
});
