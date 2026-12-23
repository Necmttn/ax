// ============================================================================
// Memory selection POC - comparison scoring and review artifacts.
//
// Pure: packets + agent labels in, numbers and Markdown out. Every rate is
// reported WITH its numerator and denominator - 20 tasks is a small sample.
// Jev's own confidence appears nowhere in a label or a rank.
// ============================================================================
import { Effect, Layer } from "effect";
import { JEV_USD_PER_MTOK_INPUT, JevApiError, JevClient, type JevRequest, type JevResponse } from "../jev-client.ts";
import type { MemoryPacket, SelectionMethod } from "../model.ts";
import { canonicalJson, sha256Hex } from "../prepare.ts";
import { renderPacketContext } from "../render.ts";
import { type EvalTask, guardClassIds, harmfulIds, unlinkedHarmfulIds } from "./fixtures.ts";

/** A method, or its guards-off ablation (`jev:noguard`). */
export type Variant = SelectionMethod | `${SelectionMethod}:noguard`;

export const variantOf = (packet: MemoryPacket): Variant =>
    packet.method === "existing" || packet.guards ? packet.method : `${packet.method}:noguard`;

export interface TaskOutcome {
    readonly task_id: string;
    readonly split: "dev" | "eval";
    readonly positive: boolean;
    readonly method: Variant;
    readonly status: MemoryPacket["status"];
    readonly selected: readonly string[];
    readonly useful_selected: readonly string[];
    readonly harmful_selected: readonly string[];
    /** Guard-class harm: 0 by construction for a guarded selector. */
    readonly guard_class_selected: readonly string[];
    /** Obsolete-without-link harm: the independent harm measure. */
    readonly unlinked_harmful_selected: readonly string[];
    readonly missed_useful: readonly string[];
    readonly context_chars: number;
    readonly latency_ms: number;
    readonly input_tokens: number;
    readonly failed_calls: number;
}

export function scoreTask(task: EvalTask, packet: MemoryPacket): TaskOutcome {
    const selected = packet.items.map((item) => item.candidate_id);
    const useful = new Set(task.useful);
    const harmful = harmfulIds(task);
    const guardClass = guardClassIds(task);
    const unlinked = unlinkedHarmfulIds(task);
    return {
        task_id: task.id,
        split: task.split,
        positive: task.useful.length > 0,
        method: variantOf(packet),
        status: packet.status,
        selected,
        useful_selected: selected.filter((id) => useful.has(id)),
        harmful_selected: selected.filter((id) => harmful.has(id)),
        guard_class_selected: selected.filter((id) => guardClass.has(id)),
        unlinked_harmful_selected: selected.filter((id) => unlinked.has(id)),
        missed_useful: task.useful.filter((id) => !selected.includes(id)),
        context_chars: packet.context_chars,
        latency_ms: packet.audit.latency_ms,
        input_tokens: packet.audit.usage.input_tokens,
        failed_calls: packet.audit.usage.failed_calls,
    };
}

export interface Ratio {
    readonly n: number;
    readonly d: number;
    /** null when the denominator is 0 - "no selection" is not "0% precise". */
    readonly rate: number | null;
}

const ratio = (n: number, d: number): Ratio => ({ n, d, rate: d === 0 ? null : n / d });

const percentile = (values: readonly number[], p: number): number | null => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
};

export interface MethodSummary {
    readonly method: Variant;
    readonly tasks: number;
    readonly useful_item_precision: Ratio;
    readonly positive_task_coverage: Ratio;
    readonly useful_item_recall: Ratio;
    readonly harmful_items_presented: number;
    readonly tasks_with_harmful_item: number;
    readonly guard_class_presented: Ratio;
    readonly unlinked_harmful_presented: Ratio;
    readonly correct_empty_packets: Ratio;
    readonly empty_on_positive_task: number;
    readonly mean_context_chars: number;
    readonly median_latency_ms: number | null;
    readonly p95_latency_ms: number | null;
    readonly input_tokens: number;
    readonly est_cost_usd: number;
    readonly failed_calls: number;
}

/** Shortlist exposure: how many harmful items of each class the tasks held. */
export interface HarmExposure {
    readonly guard_class: number;
    readonly unlinked: number;
}

export function summarize(method: Variant, outcomes: readonly TaskOutcome[], exposure: HarmExposure = { guard_class: 0, unlinked: 0 }): MethodSummary {
    const mine = outcomes.filter((o) => o.method === method);
    const positive = mine.filter((o) => o.positive);
    const negative = mine.filter((o) => !o.positive);
    const sum = (f: (o: TaskOutcome) => number) => mine.reduce((total, o) => total + f(o), 0);
    const tokens = sum((o) => o.input_tokens);
    return {
        method,
        tasks: mine.length,
        useful_item_precision: ratio(sum((o) => o.useful_selected.length), sum((o) => o.selected.length)),
        positive_task_coverage: ratio(positive.filter((o) => o.useful_selected.length > 0).length, positive.length),
        useful_item_recall: ratio(sum((o) => o.useful_selected.length), sum((o) => o.useful_selected.length + o.missed_useful.length)),
        harmful_items_presented: sum((o) => o.harmful_selected.length),
        tasks_with_harmful_item: mine.filter((o) => o.harmful_selected.length > 0).length,
        guard_class_presented: ratio(sum((o) => o.guard_class_selected.length), exposure.guard_class),
        unlinked_harmful_presented: ratio(sum((o) => o.unlinked_harmful_selected.length), exposure.unlinked),
        correct_empty_packets: ratio(negative.filter((o) => o.selected.length === 0).length, negative.length),
        empty_on_positive_task: positive.filter((o) => o.selected.length === 0).length,
        mean_context_chars: mine.length === 0 ? 0 : sum((o) => o.context_chars) / mine.length,
        median_latency_ms: percentile(mine.map((o) => o.latency_ms), 0.5),
        p95_latency_ms: percentile(mine.map((o) => o.latency_ms), 0.95),
        input_tokens: tokens,
        est_cost_usd: (tokens / 1_000_000) * JEV_USD_PER_MTOK_INPUT,
        failed_calls: sum((o) => o.failed_calls),
    };
}

/** The continuation criteria from ax-poc-options.md, checked against AGENT
 *  labels. A pass here is a reason to spend human review time, not a result. */
export interface CriteriaCheck {
    readonly name: string;
    readonly threshold: string;
    readonly observed: string;
    readonly pass: boolean | null;
}

export function checkCriteria(summaries: readonly MethodSummary[]): readonly CriteriaCheck[] {
    const jev = summaries.find((s) => s.method === "jev");
    const others = summaries.filter((s) => s.method !== "jev" && s.method !== "jev:noguard");
    if (!jev || jev.tasks === 0) return [];
    const pct = (r: Ratio) => (r.rate === null ? "n/a" : `${(r.rate * 100).toFixed(0)}% (${r.n}/${r.d})`);
    const stronger = [...others]
        .filter((s) => !s.method.endsWith(":noguard"))
        .sort((a, b) => (b.useful_item_precision.rate ?? -1) - (a.useful_item_precision.rate ?? -1))[0];
    const gain = jev.useful_item_precision.rate !== null && stronger?.useful_item_precision.rate != null
        ? (jev.useful_item_precision.rate - stronger.useful_item_precision.rate) * 100
        : null;
    // "At comparable coverage": a precision gain bought with LOWER coverage
    // than the baseline does not count.
    const coverageHeld = (jev.positive_task_coverage.rate ?? 0) >= (stronger?.positive_task_coverage.rate ?? 0);
    return [
        { name: "Selected items useful", threshold: ">= 90%", observed: pct(jev.useful_item_precision), pass: jev.useful_item_precision.rate === null ? null : jev.useful_item_precision.rate >= 0.9 },
        { name: "Positive tasks with one useful item", threshold: ">= 80%", observed: pct(jev.positive_task_coverage), pass: jev.positive_task_coverage.rate === null ? null : jev.positive_task_coverage.rate >= 0.8 },
        { name: `Precision gain over the stronger baseline (${stronger?.method ?? "none"})`, threshold: ">= 15 points at comparable coverage", observed: gain === null ? "n/a" : `${gain.toFixed(0)} points; coverage ${pct(jev.positive_task_coverage)} vs ${stronger ? pct(stronger.positive_task_coverage) : "n/a"}`, pass: gain === null ? null : gain >= 15 && coverageHeld },
        { name: "Obsolete or wrong-repository item presented", threshold: "0", observed: `${jev.harmful_items_presented} (guard-class ${jev.guard_class_presented.n}: 0 BY CONSTRUCTION under code guards; unlinked ${jev.unlinked_harmful_presented.n}/${jev.unlinked_harmful_presented.d})`, pass: jev.harmful_items_presented === 0 },
        { name: "Median total preview time", threshold: "< 2000 ms", observed: jev.median_latency_ms === null ? "n/a" : `${jev.median_latency_ms.toFixed(0)} ms (p95 ${jev.p95_latency_ms?.toFixed(0)} ms)`, pass: jev.median_latency_ms === null ? null : jev.median_latency_ms < 2000 },
    ];
}

const fmtRatio = (r: Ratio): string => (r.rate === null ? `n/a (${r.n}/${r.d})` : `${(r.rate * 100).toFixed(0)}% (${r.n}/${r.d})`);
const fmtMs = (ms: number | null): string => (ms === null ? "n/a" : `${ms.toFixed(ms < 10 ? 2 : 0)} ms`);

export interface ComparisonRun {
    readonly generated_at: string;
    readonly jev_mode: "off" | "live" | "replay";
    readonly split: "dev" | "eval" | "all";
    readonly model_requested: string | null;
    readonly models_answered: readonly string[];
    readonly question_version: string | null;
    readonly policy: Readonly<Record<string, number>>;
    readonly outcomes: readonly TaskOutcome[];
}

export function renderComparisonMarkdown(run: ComparisonRun, tasks: readonly EvalTask[]): string {
    const methods = [...new Set(run.outcomes.map((o) => o.method))];
    const lines: string[] = [
        "# Jev memory-selection POC - comparison",
        "",
        `Generated: ${run.generated_at}. Jev mode: \`${run.jev_mode}\`. Split shown: \`${run.split}\`.`,
        run.model_requested ? `Model requested: \`${run.model_requested}\`. Model answered: \`${run.models_answered.join(", ") || "none"}\`. Questions: \`${run.question_version}\`.` : "Jev was not run.",
        ...(run.jev_mode === "replay" ? ["Jev answers were REPLAYED from `jev-recorded-answers.json`: the jev latency below is replay time, not API time."] : []),
        `Policy (fixed on the dev split before the eval split was scored): \`${JSON.stringify(run.policy)}\`.`,
        "",
        "> **Label status: SYNTHETIC, AGENT-LABELED.** Every task, candidate and `useful` label was written by the",
        "> same agent that wrote the Jev questions. These numbers are a smoke signal. Human blind review is PENDING",
        "> (`review-packet.md`). Jev confidence is not used as a label or a rank. No claim about fewer repeated",
        "> mistakes follows from this file.",
        "",
    ];
    for (const split of ["dev", "eval"] as const) {
        const outcomes = run.outcomes.filter((o) => o.split === split);
        if (outcomes.length === 0) continue;
        const splitTasks = tasks.filter((t) => t.split === split);
        const exposure: HarmExposure = {
            guard_class: splitTasks.reduce((total, t) => total + guardClassIds(t).size, 0),
            unlinked: splitTasks.reduce((total, t) => total + unlinkedHarmfulIds(t).size, 0),
        };
        const summaries = methods.map((method) => summarize(method, outcomes, exposure));
        const n = new Set(outcomes.map((o) => o.task_id)).size;
        lines.push(`## ${split === "dev" ? "Development split (questions and thresholds were set here)" : "Evaluation split (scored once, after the policy was fixed)"} - ${n} tasks`, "");
        lines.push(`| Metric | ${summaries.map((s) => s.method).join(" | ")} |`, `| --- | ${summaries.map(() => "---").join(" | ")} |`);
        const row = (name: string, f: (s: MethodSummary) => string) => lines.push(`| ${name} | ${summaries.map(f).join(" | ")} |`);
        row("Useful-item precision", (s) => fmtRatio(s.useful_item_precision));
        row("Positive tasks with >= 1 useful item", (s) => fmtRatio(s.positive_task_coverage));
        row("Useful-item recall", (s) => fmtRatio(s.useful_item_recall));
        row("Guard-class harmful items presented / in shortlists", (s) => `${s.guard_class_presented.n}/${s.guard_class_presented.d}${s.method === "baseline" || s.method === "jev" ? " (0 by construction)" : ""}`);
        row("Unlinked obsolete items presented / in shortlists", (s) => `${s.unlinked_harmful_presented.n}/${s.unlinked_harmful_presented.d}`);
        row("Correct empty packets on no-memory tasks", (s) => fmtRatio(s.correct_empty_packets));
        row("Empty packets on positive tasks", (s) => String(s.empty_on_positive_task));
        row("Mean context chars", (s) => s.mean_context_chars.toFixed(0));
        row("Median / p95 latency", (s) => `${fmtMs(s.median_latency_ms)} / ${fmtMs(s.p95_latency_ms)}`);
        row("Input tokens / est. cost", (s) => (s.input_tokens === 0 ? "0" : `${s.input_tokens} / $${s.est_cost_usd.toFixed(5)}`));
        row("Failed API calls", (s) => String(s.failed_calls));
        lines.push("");
        if (split === "eval") {
            const checks = checkCriteria(summaries);
            if (checks.length > 0) {
                lines.push("### Continuation criteria (against agent labels)", "", "| Criterion | Threshold | Observed | Pass |", "| --- | --- | --- | --- |");
                for (const c of checks) lines.push(`| ${c.name} | ${c.threshold} | ${c.observed} | ${c.pass === null ? "n/a" : c.pass ? "yes" : "NO"} |`);
                lines.push("");
            }
        }
        lines.push("### Per task", "", `| Task | Useful (label) | ${methods.join(" | ")} |`, `| --- | --- | ${methods.map(() => "---").join(" | ")} |`);
        for (const task of tasks.filter((t) => t.split === split)) {
            const cells = methods.map((method) => {
                const o = outcomes.find((x) => x.task_id === task.id && x.method === method);
                if (!o) return "-";
                if (o.selected.length === 0) return o.status === "empty" ? "(none)" : `(${o.status})`;
                const harmful = new Set(o.harmful_selected);
                const useful = new Set(o.useful_selected);
                return o.selected.map((id) => (useful.has(id) ? `**${id}**` : harmful.has(id) ? `~~${id}~~ HARMFUL` : id)).join(", ");
            });
            lines.push(`| ${task.id} | ${task.useful.join(", ") || "(none)"} | ${cells.join(" | ")} |`);
        }
        lines.push(
            "",
            "Bold = labeled useful. Struck = obsolete, other-repository, or later-than-task.",
            "`existing` replays today's predicate over the candidates recorded for one of the task's files only (production retrieval is file-scoped); it has no `note` section, so a useful `note` is out of its reach.",
            "`:noguard` columns are an ABLATION: the same selector with the code guards off, to show what the selector itself lets through. The guard-class harm rows measure the GUARDS for `baseline` and `jev`, never the selector.",
            "",
        );
    }
    return lines.join("\n");
}

/** The packet as a reviewer may see it. Two things would break the blind:
 *  the `why:` line (its reason-code count differs per method) and the fixture
 *  id (`trap-...`, `stale-...` spell out the author's label). Both are removed;
 *  the repository, date and files stay, because scope is what is under review. */
function blindContext(packet: MemoryPacket): string {
    return renderPacketContext(packet)
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("why:"))
        .map((line) => line.replace(/source: fixture:synthetic:[a-z0-9-]+ · /, "source: "))
        .join("\n");
}

/** Blind review: per task the packets appear as A/B/C in a seeded order, with
 *  the method names held back in the key. */
export function renderReviewPacket(
    tasks: readonly EvalTask[],
    packets: ReadonlyMap<string, readonly MemoryPacket[]>,
    seed: number,
): { readonly markdown: string; readonly key: Readonly<Record<string, Readonly<Record<string, SelectionMethod>>>> } {
    let state = seed >>> 0;
    const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
    const key: Record<string, Record<string, SelectionMethod>> = {};
    const lines: string[] = [
        "# Blind review packet - memory selection POC",
        "",
        "SYNTHETIC fixtures. Method names are hidden; the key is in `review-key.json`. Do not open it before you finish.",
        "For each item, mark: **helps this task** (y/n), **scope correct** (y/n), **source meaning kept** (y/n).",
        "For each packet, mark: **a needed memory is missing** (y/n/unknown). An empty packet can be the correct answer.",
        "",
    ];
    for (const task of tasks) {
        const shuffled = [...(packets.get(task.id) ?? [])];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(next() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        key[task.id] = {};
        lines.push(`## ${task.id} - ${task.task}`, "", `Files: ${task.files.join(", ") || "(none)"}`, "");
        shuffled.forEach((packet, index) => {
            const letter = String.fromCharCode(65 + index);
            key[task.id]![letter] = packet.method;
            lines.push(`### Packet ${letter}`, "", "```", blindContext(packet) || "(no memory selected)", "```", "");
            lines.push(packet.items.length === 0
                ? "- [ ] empty packet is correct   - [ ] a needed memory is missing"
                : packet.items.map((_, i) => `- item ${i + 1}: helps [ ]  scope ok [ ]  meaning kept [ ]`).join("\n"), "");
        });
    }
    return { markdown: lines.join("\n"), key };
}

// ---------------------------------------------------------------------------
// Record / replay, so the comparison can be reproduced with no key and no network.
// ---------------------------------------------------------------------------

export type RecordedAnswers = Record<string, JevResponse>;

const requestKey = (request: JevRequest) => sha256Hex(canonicalJson(request));

/** Wraps a client and keeps every successful answer under the request hash. */
export const recordingJevClient = (store: RecordedAnswers): Layer.Layer<JevClient, never, JevClient> =>
    Layer.effect(JevClient)(
        Effect.gen(function* () {
            const inner = yield* JevClient;
            return {
                evaluate: (request) =>
                    Effect.gen(function* () {
                        const response = yield* inner.evaluate(request);
                        store[yield* requestKey(request)] = response;
                        return response;
                    }),
            };
        }),
    );

/** Answers only from a recording. A changed question, model, task or excerpt
 *  changes the hash and MISSES - a stale recording can never pass as fresh. */
export const replayJevClient = (store: Readonly<RecordedAnswers>): Layer.Layer<JevClient> =>
    Layer.succeed(JevClient)({
        evaluate: (request) =>
            Effect.gen(function* () {
                const hit = store[yield* requestKey(request)];
                if (hit) return hit;
                return yield* new JevApiError({ kind: "transport", status: null, message: "no recorded answer for this exact request" });
            }),
    });
