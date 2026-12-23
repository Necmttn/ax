// ============================================================================
// Memory selection POC - packet rendering. Code renders every line from typed
// fields; no model writes an explanation, a summary or a command.
// ============================================================================
import type { MemoryPacket, ReasonCode, SelectedItem } from "./model.ts";

const REASON_TEXT: Readonly<Record<ReasonCode, string>> = {
    existing_signal_order: "current file-memory order",
    lexical_overlap: "shares task words",
    jev_relevant: "judged relevant to the task",
    jev_actionable: "judged to change a step of the task",
    jev_scope_compatible: "judged in scope",
    scope_unknown: "SCOPE UNKNOWN - verify before use",
};

const day = (iso: string | null): string => {
    if (!iso) return "unknown date";
    const date = new Date(iso);
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "unknown date";
};

const sourceLine = (item: SelectedItem): string => {
    const parts = [
        `${item.source.table}:${item.source.id}`,
        item.source.session_id ? `session ${item.source.session_id}` : null,
        item.source.sha ? `sha ${item.source.sha.slice(0, 10)}` : null,
        day(item.source_ts),
        `repo ${item.scope.repository ?? "UNKNOWN"}`,
        item.scope.files.length > 0 ? `files ${item.scope.files.slice(0, 3).join(", ")}` : null,
    ].filter(Boolean);
    return parts.join(" · ");
};

/** The block an agent would see. Empty string when the packet has no item -
 *  "no memory" is a valid result and renders as nothing. */
export function renderPacketContext(packet: MemoryPacket): string {
    if (packet.items.length === 0) return "";
    const lines: string[] = ["<ax_memory_preview>", `Task: ${packet.task}`, ""];
    packet.items.forEach((item, index) => {
        lines.push(`${index + 1}. [${item.kind}] "${item.excerpt.replace(/\s+/g, " ").trim()}${item.excerpt_truncated ? " [cut]" : ""}"`);
        lines.push(`   source: ${sourceLine(item)}`);
        lines.push(`   why: ${item.reason_codes.map((code) => REASON_TEXT[code]).join("; ")}`);
    });
    lines.push("</ax_memory_preview>");
    return lines.join("\n");
}

/** Human-facing summary for the preview command: the block plus the audit. */
export function renderPacketReport(packet: MemoryPacket): string {
    const { audit } = packet;
    const lines: string[] = [
        `method: ${packet.method}   status: ${packet.status}   items: ${packet.items.length}   context chars: ${packet.context_chars}`,
        renderPacketContext(packet) || "(no memory selected)",
        "",
        `request hash: ${audit.request_hash.slice(0, 16)}   candidates: ${Object.keys(audit.candidate_hashes).length}   latency: ${audit.latency_ms.toFixed(0)} ms`,
    ];
    if (audit.model_requested) {
        lines.push(
            `model: ${audit.model_requested} (answered: ${audit.models_answered.join(", ") || "none"})   questions: ${audit.question_version}`,
            `usage: ${audit.usage.input_tokens} in / ${audit.usage.output_tokens} out tokens, ${audit.usage.calls} calls, ${audit.usage.failed_calls} failed`,
        );
    }
    if (audit.redaction_rules.length > 0) lines.push(`redaction rules applied: ${audit.redaction_rules.join(", ")}`);
    const byCode = new Map<string, number>();
    for (const exclusion of packet.exclusions) byCode.set(exclusion.code, (byCode.get(exclusion.code) ?? 0) + 1);
    if (byCode.size > 0) {
        lines.push(`excluded: ${[...byCode].map(([code, n]) => `${code}=${n}`).join(", ")}`);
    }
    return lines.join("\n");
}
