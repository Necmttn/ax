// ============================================================================
// Memory selection POC - human blind review: one self-contained HTML page the
// reviewer opens from disk, and the scorer that joins the saved marks with the
// hidden key. The page carries NO method name and NO fixture id; the reviewer
// sees letters. Marks stay in the browser (localStorage) and leave as a JSON
// download, so nothing here needs a server.
// ============================================================================
import { Schema } from "effect";
import type { MemoryPacket } from "../model.ts";
import type { EvalTask } from "./fixtures.ts";
import { type Variant, variantOf } from "./compare.ts";

export const REVIEW_SEED = 20260918;
const METHOD_ORDER: readonly Variant[] = ["existing", "baseline", "jev", "existing:noguard", "baseline:noguard", "jev:noguard"];

/** Seeded shuffle - the SAME order as review-packet.md for the same seed. */
export function shuffledPackets(
    tasks: readonly EvalTask[],
    packets: ReadonlyMap<string, readonly MemoryPacket[]>,
    seed: number,
): ReadonlyMap<string, readonly MemoryPacket[]> {
    let state = seed >>> 0;
    const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
    const out = new Map<string, readonly MemoryPacket[]>();
    for (const task of tasks) {
        const shuffled = [...(packets.get(task.id) ?? [])];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(next() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        out.set(task.id, shuffled);
    }
    return out;
}

const letterOf = (index: number) => String.fromCharCode(65 + index);

const day = (iso: string | null): string => (iso ? iso.slice(0, 10) : "unknown date");

interface BlindItem {
    readonly kind: string;
    readonly excerpt: string;
    readonly truncated: boolean;
    readonly date: string;
    readonly repository: string;
    readonly files: readonly string[];
}

interface BlindPacket {
    readonly letter: string;
    readonly items: readonly BlindItem[];
}

interface BlindTask {
    readonly id: string;
    readonly task: string;
    readonly files: readonly string[];
    readonly packets: readonly BlindPacket[];
}

/** What the page embeds: letters, excerpts, provenance. Nothing that names a method. */
export function blindTasks(
    tasks: readonly EvalTask[],
    packets: ReadonlyMap<string, readonly MemoryPacket[]>,
    seed: number,
): readonly BlindTask[] {
    const order = shuffledPackets(tasks, packets, seed);
    return tasks.map((task) => ({
        id: task.id,
        task: task.task,
        files: task.files,
        packets: (order.get(task.id) ?? []).map((packet, index) => ({
            letter: letterOf(index),
            items: packet.items.map((item) => ({
                kind: item.kind,
                excerpt: item.excerpt,
                truncated: item.excerpt_truncated,
                date: day(item.source_ts),
                repository: item.scope.repository ?? "UNKNOWN",
                files: item.scope.files,
            })),
        })),
    }));
}

export function reviewKey(
    tasks: readonly EvalTask[],
    packets: ReadonlyMap<string, readonly MemoryPacket[]>,
    seed: number,
): Readonly<Record<string, Readonly<Record<string, Variant>>>> {
    const order = shuffledPackets(tasks, packets, seed);
    return Object.fromEntries(tasks.map((task) => [
        task.id,
        Object.fromEntries((order.get(task.id) ?? []).map((packet, index) => [letterOf(index), variantOf(packet)])),
    ]));
}

const YesNo = Schema.Literals(["y", "n"]);
const ItemMark = Schema.Struct({
    helps: Schema.optional(YesNo),
    scope: Schema.optional(YesNo),
    meaning: Schema.optional(YesNo),
});
const PacketMark = Schema.Struct({
    missing: Schema.optional(Schema.Literals(["y", "n", "unknown"])),
    items: Schema.Array(ItemMark),
});
export const ReviewResultsSchema = Schema.Struct({
    v: Schema.Literal(1),
    seed: Schema.Number,
    reviewer: Schema.optional(Schema.String),
    saved_at: Schema.optional(Schema.String),
    tasks: Schema.Record(Schema.String, Schema.Record(Schema.String, PacketMark)),
});
export type ReviewResults = typeof ReviewResultsSchema.Type;
export const decodeReviewResults = Schema.decodeUnknownEffect(ReviewResultsSchema);

export interface HumanMethodScore {
    readonly method: Variant;
    readonly items_marked: number;
    readonly items_total: number;
    readonly helpful_items: number;
    readonly scope_wrong_items: number;
    readonly meaning_lost_items: number;
    readonly packets_marked: number;
    readonly packets_with_helpful_item: number;
    readonly packets_missing_memory: number;
    readonly packets_missing_unknown: number;
    /** Human helpful=y vs the agent `useful` label, over marked items. */
    readonly agrees_with_agent_label: number;
    readonly disagrees_with_agent_label: number;
}

export interface HumanReviewSummary {
    readonly tasks_total: number;
    readonly tasks_touched: number;
    readonly methods: readonly HumanMethodScore[];
    /** Tasks where the reviewer marked at least one helpful item in ANY packet. */
    readonly tasks_with_any_helpful: number;
}

/** Joins the saved marks with the key. Unmarked items are not counted; the
 *  denominators say how much of the packet was actually reviewed. */
export function scoreReview(
    results: ReviewResults,
    key: Readonly<Record<string, Readonly<Record<string, Variant>>>>,
    tasks: readonly EvalTask[],
    packets: ReadonlyMap<string, readonly MemoryPacket[]>,
): HumanReviewSummary {
    const order = shuffledPackets(tasks, packets, results.seed);
    const byMethod = new Map<Variant, {
        items_marked: number; items_total: number; helpful: number; scope_wrong: number; meaning_lost: number;
        packets_marked: number; packets_helpful: number; missing_y: number; missing_unknown: number; agree: number; disagree: number;
    }>();
    const bucket = (method: Variant) => {
        let b = byMethod.get(method);
        if (!b) {
            b = { items_marked: 0, items_total: 0, helpful: 0, scope_wrong: 0, meaning_lost: 0, packets_marked: 0, packets_helpful: 0, missing_y: 0, missing_unknown: 0, agree: 0, disagree: 0 };
            byMethod.set(method, b);
        }
        return b;
    };
    let touched = 0;
    let anyHelpful = 0;
    for (const task of tasks) {
        const marks = results.tasks[task.id];
        const useful = new Set(task.useful);
        let taskTouched = false;
        let taskHelpful = false;
        (order.get(task.id) ?? []).forEach((packet, index) => {
            const letter = letterOf(index);
            const method = key[task.id]?.[letter];
            if (!method) return;
            const b = bucket(method);
            b.items_total += packet.items.length;
            const mark = marks?.[letter];
            if (!mark) return;
            let packetMarked = mark.missing !== undefined;
            let packetHelpful = false;
            packet.items.forEach((item, i) => {
                const m = mark.items[i];
                if (!m || m.helps === undefined) return;
                packetMarked = true;
                b.items_marked += 1;
                if (m.helps === "y") {
                    b.helpful += 1;
                    packetHelpful = true;
                }
                if (m.scope === "n") b.scope_wrong += 1;
                if (m.meaning === "n") b.meaning_lost += 1;
                if ((m.helps === "y") === useful.has(item.candidate_id)) b.agree += 1;
                else b.disagree += 1;
            });
            if (packetMarked) {
                taskTouched = true;
                b.packets_marked += 1;
                if (packetHelpful) {
                    b.packets_helpful += 1;
                    taskHelpful = true;
                }
                if (mark.missing === "y") b.missing_y += 1;
                if (mark.missing === "unknown") b.missing_unknown += 1;
            }
        });
        if (taskTouched) touched += 1;
        if (taskHelpful) anyHelpful += 1;
    }
    return {
        tasks_total: tasks.length,
        tasks_touched: touched,
        tasks_with_any_helpful: anyHelpful,
        methods: [...byMethod].sort(([a], [b]) => METHOD_ORDER.indexOf(a) - METHOD_ORDER.indexOf(b)).map(([method, b]) => ({
            method,
            items_marked: b.items_marked,
            items_total: b.items_total,
            helpful_items: b.helpful,
            scope_wrong_items: b.scope_wrong,
            meaning_lost_items: b.meaning_lost,
            packets_marked: b.packets_marked,
            packets_with_helpful_item: b.packets_helpful,
            packets_missing_memory: b.missing_y,
            packets_missing_unknown: b.missing_unknown,
            agrees_with_agent_label: b.agree,
            disagrees_with_agent_label: b.disagree,
        })),
    };
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((n / d) * 100).toFixed(0)}% (${n}/${d})`);

export function renderHumanReviewMarkdown(summary: HumanReviewSummary, results: ReviewResults): string {
    const lines = [
        "# Human blind review - scored",
        "",
        `Reviewer: ${results.reviewer || "(unnamed)"}. Saved: ${results.saved_at ?? "unknown"}. Seed: ${results.seed}.`,
        `Tasks with at least one mark: ${summary.tasks_touched}/${summary.tasks_total}. Tasks where the reviewer found a helpful item in any packet: ${summary.tasks_with_any_helpful}.`,
        "",
        "Denominators count MARKED items and packets only; an item the reviewer skipped is not a miss.",
        "",
        "| Metric | " + summary.methods.map((m) => m.method).join(" | ") + " |",
        "| --- | " + summary.methods.map(() => "---").join(" | ") + " |",
    ];
    const row = (name: string, f: (m: HumanMethodScore) => string) => lines.push(`| ${name} | ${summary.methods.map(f).join(" | ")} |`);
    row("Items marked / items shown", (m) => `${m.items_marked}/${m.items_total}`);
    row("Helpful items (human precision)", (m) => pct(m.helpful_items, m.items_marked));
    row("Items with wrong scope", (m) => pct(m.scope_wrong_items, m.items_marked));
    row("Items with source meaning lost", (m) => pct(m.meaning_lost_items, m.items_marked));
    row("Packets marked", (m) => String(m.packets_marked));
    row("Packets with >= 1 helpful item", (m) => pct(m.packets_with_helpful_item, m.packets_marked));
    row("Packets where a needed memory is missing", (m) => `${m.packets_missing_memory} (unknown: ${m.packets_missing_unknown})`);
    row("Agrees with agent label / disagrees", (m) => `${m.agrees_with_agent_label} / ${m.disagrees_with_agent_label}`);
    lines.push("");
    return lines.join("\n");
}

export function renderReviewHtml(blind: readonly BlindTask[], seed: number): string {
    const data = JSON.stringify({ seed, tasks: blind }).replace(/<\/script/gi, "<\\/script");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blind review - memory selection POC</title>
<style>
  :root { color-scheme: light dark; --line: #8884; --ok: #2a8; --warn: #d80; --bad: #c33; }
  body { font: 15px/1.45 system-ui, sans-serif; max-width: 1080px; margin: 0 auto; padding: 16px 20px 80px; }
  header { position: sticky; top: 0; background: Canvas; border-bottom: 1px solid var(--line); padding: 8px 0; z-index: 2; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  header .grow { flex: 1; }
  button, label.file { border: 1px solid var(--line); background: transparent; color: inherit; padding: 6px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
  button.primary { border-color: var(--ok); }
  input[type=text] { font: inherit; padding: 5px 8px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; }
  .task { border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 18px 0; }
  .task h2 { font-size: 16px; margin: 0 0 4px; }
  .task .files { opacity: .7; font-size: 13px; margin-bottom: 10px; }
  .packet { border-top: 1px dashed var(--line); padding: 10px 0; }
  .packet h3 { font-size: 14px; margin: 0 0 8px; letter-spacing: .04em; }
  .item { display: grid; grid-template-columns: 1fr auto; gap: 10px; padding: 8px 10px; margin: 6px 0; border: 1px solid var(--line); border-radius: 8px; }
  .item .kind { font-size: 12px; opacity: .7; text-transform: uppercase; }
  .item .excerpt { margin: 2px 0 4px; white-space: pre-wrap; }
  .item .prov { font-size: 12px; opacity: .7; }
  .marks { display: grid; grid-template-columns: repeat(3, auto); gap: 4px 12px; align-content: start; font-size: 13px; }
  .marks span { opacity: .8; }
  .marks label { margin-right: 4px; cursor: pointer; }
  .empty { opacity: .8; font-style: italic; padding: 6px 0; }
  .missing { font-size: 13px; margin-top: 6px; }
  .missing label { margin-right: 8px; cursor: pointer; }
  .done { border-color: var(--ok); }
  .note { font-size: 13px; opacity: .8; }
  .count { font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
<header>
  <strong>Blind review</strong>
  <span class="count" id="progress"></span>
  <span class="grow"></span>
  <input type="text" id="reviewer" placeholder="reviewer name (optional)">
  <label class="file">Load JSON<input type="file" id="load" accept="application/json" hidden></label>
  <button id="clear">Clear</button>
  <button class="primary" id="save">Save JSON</button>
</header>
<p class="note">Synthetic tasks. Packets are shown as letters; the method behind each letter is hidden.
For each item mark: <b>helps</b> this task, <b>scope</b> correct (repository, files, technology), <b>meaning</b> of the source kept.
For each packet mark whether a needed memory is <b>missing</b>. An empty packet can be the correct answer.
Marks save in this browser as you go. Press <b>Save JSON</b> at the end and send the file back.</p>
<main id="root"></main>
<script id="data" type="application/json">${data}</script>
<script>
(function () {
  const DATA = JSON.parse(document.getElementById("data").textContent);
  const KEY = "ax-memsel-review-" + DATA.seed;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let marks = load();
  const reviewerBox = document.getElementById("reviewer");
  reviewerBox.value = marks.__reviewer || "";
  const persist = () => { marks.__reviewer = reviewerBox.value; localStorage.setItem(KEY, JSON.stringify(marks)); progress(); };
  reviewerBox.addEventListener("input", persist);
  const get = (t, p, i, f) => { const m = marks[t] && marks[t][p]; if (!m) return undefined; return i === null ? m.missing : (m.items[i] || {})[f]; };
  const set = (t, p, i, f, v) => {
    marks[t] = marks[t] || {}; marks[t][p] = marks[t][p] || { items: [] };
    if (i === null) marks[t][p].missing = v; else { marks[t][p].items[i] = marks[t][p].items[i] || {}; marks[t][p].items[i][f] = v; }
    persist();
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const radio = (name, t, p, i, f, opts) => opts.map(([v, label]) =>
    '<label><input type="radio" name="' + name + '" value="' + v + '"' + (get(t, p, i, f) === v ? " checked" : "") +
    ' data-t="' + t + '" data-p="' + p + '" data-i="' + (i === null ? "" : i) + '" data-f="' + f + '"> ' + label + '</label>').join("");
  const root = document.getElementById("root");
  root.innerHTML = DATA.tasks.map((task) => '<section class="task" id="task-' + task.id + '">' +
    '<h2>' + task.id + ' - ' + esc(task.task) + '</h2>' +
    '<div class="files">Files: ' + (task.files.length ? esc(task.files.join(", ")) : "(none)") + '</div>' +
    task.packets.map((pk) => '<div class="packet" id="pk-' + task.id + '-' + pk.letter + '"><h3>Packet ' + pk.letter + '</h3>' +
      (pk.items.length === 0 ? '<div class="empty">(no memory selected)</div>' :
        pk.items.map((it, i) => '<div class="item"><div>' +
          '<div class="kind">' + esc(it.kind) + '</div>' +
          '<div class="excerpt">' + esc(it.excerpt) + (it.truncated ? ' <i>[cut]</i>' : '') + '</div>' +
          '<div class="prov">' + esc(it.date) + ' · repo ' + esc(it.repository) + (it.files.length ? ' · files ' + esc(it.files.join(", ")) : '') + '</div>' +
          '</div><div class="marks">' +
          '<span>helps</span><span>scope ok</span><span>meaning kept</span>' +
          ["helps", "scope", "meaning"].map((f) => '<div>' + radio(task.id + pk.letter + i + f, task.id, pk.letter, i, f, [["y", "yes"], ["n", "no"]]) + '</div>').join("") +
          '</div></div>').join("")) +
      '<div class="missing">A needed memory is missing from this packet: ' +
      radio(task.id + pk.letter + "missing", task.id, pk.letter, null, "missing", [["y", "yes"], ["n", "no"], ["unknown", "cannot tell"]]) + '</div>' +
    '</div>').join("") + '</section>').join("");
  root.addEventListener("change", (e) => {
    const el = e.target; if (!el.dataset || !el.dataset.f) return;
    set(el.dataset.t, el.dataset.p, el.dataset.i === "" ? null : Number(el.dataset.i), el.dataset.f, el.value);
  });
  function progress() {
    let total = 0, done = 0;
    DATA.tasks.forEach((task) => task.packets.forEach((pk) => {
      total += 1;
      const complete = get(task.id, pk.letter, null, "missing") !== undefined && pk.items.every((_, i) => get(task.id, pk.letter, i, "helps") !== undefined);
      document.getElementById("pk-" + task.id + "-" + pk.letter).classList.toggle("done", complete);
      if (complete) done += 1;
    }));
    document.getElementById("progress").textContent = done + " / " + total + " packets complete";
  }
  document.getElementById("save").addEventListener("click", () => {
    const tasks = {};
    for (const t in marks) if (t !== "__reviewer") tasks[t] = marks[t];
    const out = { v: 1, seed: DATA.seed, reviewer: reviewerBox.value, saved_at: new Date().toISOString(), tasks };
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "review-results.json"; a.click();
  });
  document.getElementById("load").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    file.text().then((text) => { const j = JSON.parse(text); marks = j.tasks || {}; marks.__reviewer = j.reviewer || ""; persist(); location.reload(); });
  });
  document.getElementById("clear").addEventListener("click", () => { if (confirm("Clear all marks in this browser?")) { localStorage.removeItem(KEY); location.reload(); } });
  progress();
})();
</script>
</body>
</html>
`;
}

export interface ReviewAgreement {
    readonly items_both_marked: number;
    readonly helps_agree: number;
    readonly helps_percent: number | null;
    /** Cohen's kappa on `helps`; null when undefined (no marks or no variance). */
    readonly helps_kappa: number | null;
    readonly packets_both_marked: number;
    readonly missing_agree: number;
}

/** Inter-rater agreement between two saved reviews of the same page. */
export function reviewAgreement(a: ReviewResults, b: ReviewResults): ReviewAgreement {
    let n = 0;
    let agree = 0;
    let aYes = 0;
    let bYes = 0;
    let packets = 0;
    let missingAgree = 0;
    for (const [taskId, lettersA] of Object.entries(a.tasks)) {
        const lettersB = b.tasks[taskId];
        if (!lettersB) continue;
        for (const [letter, packetA] of Object.entries(lettersA)) {
            const packetB = lettersB[letter];
            if (!packetB) continue;
            if (packetA.missing !== undefined && packetB.missing !== undefined) {
                packets += 1;
                if (packetA.missing === packetB.missing) missingAgree += 1;
            }
            packetA.items.forEach((itemA, i) => {
                const itemB = packetB.items[i];
                if (!itemB || itemA.helps === undefined || itemB.helps === undefined) return;
                n += 1;
                if (itemA.helps === itemB.helps) agree += 1;
                if (itemA.helps === "y") aYes += 1;
                if (itemB.helps === "y") bYes += 1;
            });
        }
    }
    const po = n === 0 ? null : agree / n;
    const pe = n === 0 ? null : (aYes / n) * (bYes / n) + (1 - aYes / n) * (1 - bYes / n);
    const kappa = po === null || pe === null || pe === 1 ? null : (po - pe) / (1 - pe);
    return {
        items_both_marked: n,
        helps_agree: agree,
        helps_percent: po,
        helps_kappa: kappa,
        packets_both_marked: packets,
        missing_agree: missingAgree,
    };
}
