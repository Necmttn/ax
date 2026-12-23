import { useState, type CSSProperties } from "react";
import type { InspectTrajectoryRecordDto, SpawnedChild } from "@ax/lib/shared/dashboard-types";
import type { SessionTimelinePayload, TimelineEventKind, TimelineSegment } from "../api.ts";

export type TrajectoryLane = "input" | "model" | "tool" | "events";
export type TrajectoryEventTone = TimelineEventKind | TimelineSegment["boundary"];

const TONE_PRIORITY: ReadonlyArray<TrajectoryEventTone> = [
    "failure", "correction", "compaction", "checkpoint", "commit", "outcome",
    "decision", "file_edit", "skill_invocation", "time_gap", "ask", "session_start",
];

/** Lane order is the run's causal order: what went in, what the model said,
 *  what it ran, what happened. Each lane keeps its own records. */
const LANES: ReadonlyArray<{ readonly lane: TrajectoryLane; readonly label: string }> = [
    { lane: "input", label: "input" },
    { lane: "model", label: "model" },
    { lane: "tool", label: "tools" },
    { lane: "events", label: "events" },
];

export interface TrajectoryTimeBounds {
    readonly startMs: number;
    readonly endMs: number;
    readonly durationMs: number;
}

export interface TrajectoryEventMarker {
    readonly id: string;
    readonly started_at: string;
    readonly seq: number | null;
    readonly tone: TrajectoryEventTone;
    readonly title: string;
}

export type TrajectoryLaneCounts = Readonly<Record<TrajectoryLane, number>>;

export interface TrajectoryAxisTick {
    /** Position along the track, 0-100. */
    readonly pct: number;
    readonly ms: number;
    /** Ticks without a label are drawn as a bare hairline. */
    readonly labelled: boolean;
}

const validMs = (value: string | null | undefined): number | null => {
    if (!value) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
};

export function trajectoryTimeBounds(
    records: ReadonlyArray<InspectTrajectoryRecordDto>,
    timeline: Pick<SessionTimelinePayload, "highlights" | "events" | "segments"> | null | undefined,
): TrajectoryTimeBounds | null {
    const starts = records.flatMap((record) => {
        const ms = validMs(record.started_at);
        return ms === null ? [] : [ms];
    });
    const ends = records.flatMap((record) => {
        const ms = validMs(record.started_at);
        return ms === null ? [] : [ms + Math.max(0, record.duration_ms ?? 0)];
    });
    const highlightStart = validMs(timeline?.highlights.started_at);
    const highlightEnd = validMs(timeline?.highlights.ended_at);
    const eventTimes = timeline?.events.flatMap((event) => {
        const ms = validMs(event.ts);
        return ms === null ? [] : [ms];
    }) ?? [];
    const segmentEnds = timeline?.segments.flatMap((segment) => {
        const ms = validMs(segment.ended_at ?? segment.started_at);
        return ms === null ? [] : [ms];
    }) ?? [];
    const allStarts = [...starts, ...eventTimes, ...(highlightStart === null ? [] : [highlightStart])];
    const allEnds = [...ends, ...eventTimes, ...segmentEnds, ...(highlightEnd === null ? [] : [highlightEnd])];
    if (allStarts.length === 0 || allEnds.length === 0) return null;
    const startMs = Math.min(...allStarts);
    const rawEnd = Math.max(...allEnds);
    const endMs = rawEnd > startMs ? rawEnd : startMs + 1;
    return { startMs, endMs, durationMs: endMs - startMs };
}

export function trajectoryEventMarkers(
    timeline: Pick<SessionTimelinePayload, "events" | "segments"> | null | undefined,
): ReadonlyArray<TrajectoryEventMarker> {
    if (!timeline) return [];
    const raw: Array<{ started_at: string; seq: number | null; tone: TrajectoryEventTone; title: string }> = [];
    for (const event of timeline.events) {
        if (event.kind === "tool_call") continue;
        raw.push({
            started_at: event.ts,
            seq: event.seq,
            tone: event.kind,
            title: `${event.kind.replaceAll("_", " ")}: ${event.title}`,
        });
    }
    for (const segment of timeline.segments) {
        if (segment.boundary === "session_start") continue;
        raw.push({
            started_at: segment.started_at,
            seq: segment.start_seq,
            tone: segment.boundary,
            title: `${segment.boundary.replaceAll("_", " ")}: ${segment.title}`,
        });
    }

    const grouped = new Map<string, Array<(typeof raw)[number]>>();
    for (const item of raw) {
        const key = `${item.started_at}:${item.seq ?? "none"}`;
        const entries = grouped.get(key) ?? [];
        entries.push(item);
        grouped.set(key, entries);
    }
    return [...grouped.entries()].map(([id, entries]) => {
        const tones = new Set(entries.map((entry) => entry.tone));
        return {
            id,
            started_at: entries[0]!.started_at,
            seq: entries[0]!.seq,
            tone: TONE_PRIORITY.find((candidate) => tones.has(candidate)) ?? entries[0]!.tone,
            title: entries.map((entry) => entry.title).join(" | "),
        };
    });
}

/** Per-lane totals for the label gutter. The gutter doubles as the legend, so
 *  lane identity never rests on colour alone. */
export function trajectoryLaneCounts(
    records: ReadonlyArray<InspectTrajectoryRecordDto>,
    markers: ReadonlyArray<TrajectoryEventMarker>,
): TrajectoryLaneCounts {
    const counts = { input: 0, model: 0, tool: 0, events: markers.length };
    for (const record of records) counts[record.kind] += 1;
    return counts;
}

/** Evenly spaced real-clock ticks. Only the ends and the midpoint carry a
 *  label - the quarter ticks are hairlines that give the eye a ruler. */
export function trajectoryAxisTicks(bounds: TrajectoryTimeBounds): ReadonlyArray<TrajectoryAxisTick> {
    return [0, 25, 50, 75, 100].map((pct) => ({
        pct,
        ms: bounds.startMs + Math.round((bounds.durationMs * pct) / 100),
        labelled: pct === 0 || pct === 50 || pct === 100,
    }));
}

/** The clock position of the turn currently on screen, used to draw the
 *  playhead. Returns null when the active turn has no record on the map. */
export function trajectoryPlayheadMs(
    records: ReadonlyArray<InspectTrajectoryRecordDto>,
    markers: ReadonlyArray<TrajectoryEventMarker>,
    activeSeq: number | null,
): number | null {
    if (activeSeq === null) return null;
    const times = [
        ...records.flatMap((record) => record.seq === activeSeq ? [validMs(record.started_at)] : []),
        ...markers.flatMap((marker) => marker.seq === activeSeq ? [validMs(marker.started_at)] : []),
    ].filter((ms): ms is number => ms !== null);
    return times.length === 0 ? null : Math.min(...times);
}

function positionStyle(startedAt: string, durationMs: number | null, bounds: TrajectoryTimeBounds): CSSProperties {
    const startMs = validMs(startedAt) ?? bounds.startMs;
    const left = Math.max(0, Math.min(100, ((startMs - bounds.startMs) / bounds.durationMs) * 100));
    const width = durationMs === null
        ? 0
        : Math.max(0, Math.min(100 - left, (Math.max(0, durationMs) / bounds.durationMs) * 100));
    return {
        "--trajectory-left": `${left}%`,
        "--trajectory-width": `${width}%`,
    } as CSSProperties;
}

function jumpToTurn(seq: number | null): void {
    if (seq === null || typeof window === "undefined") return;
    const hash = `#turn-${seq}`;
    if (window.location.hash === hash) {
        document.getElementById(`turn-${seq}`)?.scrollIntoView({ behavior: "auto", block: "start" });
        return;
    }
    window.location.hash = hash;
}

function formatClock(ms: number): string {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Millisecond precision, for the hover readout only. The run is measured in
 *  real time, so a 21 ms tool call must be able to say so. */
function formatClockPrecise(ms: number): string {
    return `${formatClock(ms)}.${String(Math.abs(ms) % 1000).padStart(3, "0")}`;
}

function formatDuration(ms: number): string {
    if (ms < 1_000) return `${Math.round(ms)} ms`;
    if (ms < 60_000) return `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)} s`;
    const minutes = Math.floor(ms / 60_000);
    const seconds = Math.floor((ms % 60_000) / 1_000);
    return `${minutes}m ${seconds}s`;
}

/** Backend titles join with `|`. The map reads better with the house middot,
 *  and this is display-only - no record text is dropped. */
const prettyTitle = (title: string): string => title.replaceAll(" | ", " · ");

export function TrajectoryMap({ records, activeSeq, children, timeline }: {
    readonly records: ReadonlyArray<InspectTrajectoryRecordDto>;
    readonly activeSeq: number | null;
    readonly children: ReadonlyArray<SpawnedChild>;
    readonly timeline?: Pick<SessionTimelinePayload, "highlights" | "events" | "segments"> | null;
}) {
    // The scrub readout: hovering or tab-focusing a record names it in the
    // header instead of waiting on a native tooltip. Reserved row, no reflow.
    const [readout, setReadout] = useState<string | null>(null);
    const bounds = trajectoryTimeBounds(records, timeline);
    if (!bounds) return null;
    const spawnAnchors = new Set(children.flatMap((child) => child.anchor_turn_seq == null ? [] : [child.anchor_turn_seq]));
    const eventMarkers = trajectoryEventMarkers(timeline);
    const counts = trajectoryLaneCounts(records, eventMarkers);
    const ticks = trajectoryAxisTicks(bounds);
    const playheadMs = trajectoryPlayheadMs(records, eventMarkers, activeSeq);
    const summary = `${(records.length + eventMarkers.length).toLocaleString()} records · ${formatDuration(bounds.durationMs)}`;

    return (
        <section className="trajectory-map" aria-label="Session trajectory">
            <div className="trajectory-map-head">
                <strong>trajectory</strong>
                <span className="trajectory-map-readout" aria-live="polite">{readout ?? summary}</span>
            </div>
            <div className="trajectory-map-body">
                <ul className="trajectory-map-labels">
                    {LANES.map(({ lane, label }) => (
                        <li key={lane} data-lane={lane}>
                            <i className="trajectory-swatch" aria-hidden />
                            <span>{label}</span>
                            <b>{counts[lane].toLocaleString()}</b>
                        </li>
                    ))}
                </ul>
                <div
                    className="trajectory-time-track"
                    onMouseLeave={() => setReadout(null)}
                    onBlur={() => setReadout(null)}
                >
                    {LANES.map(({ lane }) => (
                        <div className={`trajectory-lane trajectory-lane-${lane}`} key={lane} aria-hidden />
                    ))}
                    {ticks.map((tick) => (
                        <div
                            className="trajectory-tick"
                            key={tick.pct}
                            style={{ "--trajectory-left": `${tick.pct}%` } as CSSProperties}
                            aria-hidden
                        />
                    ))}
                    {records.map((record) => {
                        const spawned = spawnAnchors.has(record.seq);
                        const startMs = Date.parse(record.started_at);
                        const duration = record.duration_ms === null
                            ? "no recorded duration"
                            : formatDuration(record.duration_ms);
                        const label = [
                            prettyTitle(record.title),
                            formatClockPrecise(startMs),
                            duration,
                            record.status === "error" ? "error" : null,
                            spawned ? "spawned a subagent" : null,
                        ].filter((part): part is string => part !== null).join(" · ");
                        return (
                            <button
                                type="button"
                                key={record.id}
                                className={`trajectory-record trajectory-record-${record.kind}${record.duration_ms === null ? " is-point" : ""}${record.status === "error" ? " has-error" : ""}${record.seq === activeSeq ? " is-active" : ""}${spawned ? " has-spawn" : ""}`}
                                style={positionStyle(record.started_at, record.duration_ms, bounds)}
                                title={label}
                                aria-label={label}
                                onMouseEnter={() => setReadout(label)}
                                onFocus={() => setReadout(label)}
                                onClick={() => jumpToTurn(record.seq)}
                            />
                        );
                    })}
                    {eventMarkers.map((marker) => {
                        const label = `${prettyTitle(marker.title)} · ${formatClockPrecise(Date.parse(marker.started_at))}`;
                        return (
                            <button
                                type="button"
                                key={marker.id}
                                className={`trajectory-record trajectory-record-events is-point tone-${marker.tone}${marker.seq === activeSeq ? " is-active" : ""}`}
                                style={positionStyle(marker.started_at, null, bounds)}
                                title={label}
                                aria-label={label}
                                onMouseEnter={() => setReadout(label)}
                                onFocus={() => setReadout(label)}
                                onClick={() => jumpToTurn(marker.seq)}
                            />
                        );
                    })}
                    {playheadMs === null ? null : (
                        <div
                            className="trajectory-playhead"
                            style={positionStyle(new Date(playheadMs).toISOString(), null, bounds)}
                            aria-hidden
                        />
                    )}
                </div>
            </div>
            <div className="trajectory-map-foot" aria-hidden>
                {ticks.filter((tick) => tick.labelled).map((tick) => (
                    <time key={tick.pct} dateTime={new Date(tick.ms).toISOString()} data-pct={tick.pct}>
                        {formatClock(tick.ms)}
                    </time>
                ))}
            </div>
        </section>
    );
}
