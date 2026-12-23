import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.ts";
import type {
    ExperimentDto,
    ExperimentStatus,
    ImproveActionResponse,
    ProposalDto,
    ProposalForm,
    ProposalStatus,
} from "@ax/lib/shared/dashboard-types";
import { fmtTs } from "@ax/lib/shared/formatters";
import { NextActionsPanel } from "../components/next-actions-panel.tsx";
import { ExperimentsSection } from "../components/experiments-section.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { DecisionsSection } from "../components/decisions-section.tsx";

const ALL_FORMS: ReadonlyArray<ProposalForm | "all"> = [
    "all", "skill", "subagent", "hook", "guidance", "automation",
];
const ALL_STATUSES: ReadonlyArray<ProposalStatus | "all"> = [
    "all", "open", "accepted", "rejected", "superseded",
];
const VERDICTS: ReadonlyArray<string> = [
    "adopted", "ignored", "regressed", "partial", "no_longer_needed",
];
const CONF_W: Record<string, number> = { high: 3, medium: 2, low: 1 };

/** Mirror of the server-side impactChip (next-actions.ts) - cheap parse only. */
const impactChipOf = (p: ProposalDto): string | null => {
    if (p.form === "hook") {
        const m = /est \$([\d,]+(?:\.\d+)?)/.exec(p.hypothesis);
        if (m) return `~$${m[1]} redirectable`;
    }
    if (p.form === "guidance" || p.form === "skill") {
        return p.frequency > 1 ? `${p.frequency}x recurring` : null;
    }
    return null;
};
const score = (p: ProposalDto) =>
    (CONF_W[p.confidence] ?? 1) * Math.log2(p.frequency + 1) +
    // agent-origin tiebreak above mined at equal confidence x frequency
    ((p.origin ?? "mined") === "agent" ? 0.5 : 0);

export type AgentActionUiState = {
    readonly sig: string;
    readonly status: "pending" | "queued" | "error";
    readonly message: string;
    readonly actionId?: string;
};

export function ImproveRoute() {
    const queryClient = useQueryClient();
    const [formFilter, setFormFilter] = useState<ProposalForm | "all">("all");
    const [statusFilter, setStatusFilter] = useState<ProposalStatus | "all">("open");
    const [selectedSig, setSelectedSig] = useState<string | null>(
        () => new URLSearchParams(window.location.search).get("sig"),
    );
    const [rejectReason, setRejectReason] = useState<string>("");
    const [actionError, setActionError] = useState<string | null>(null);
    const [actionInfo, setActionInfo] = useState<string | null>(null);
    const [agentActionState, setAgentActionState] = useState<AgentActionUiState | null>(null);

    const query = useQuery({
        queryKey: ["improve"],
        queryFn: () => api.improve(),
    });
    const proposals = query.data?.proposals ?? [];
    const filtered = useMemo(
        () => {
            const matches = proposals.filter((p) => {
                if (formFilter !== "all" && p.form !== formFilter) return false;
                if (statusFilter !== "all" && p.status !== statusFilter) return false;
                return true;
            });
            return [...matches].sort((a, b) => score(b) - score(a));
        },
        [proposals, formFilter, statusFilter],
    );
    // The case file opens only on an explicit Review/row click - no
    // auto-select - and resolves from ALL proposals, not the filtered view.
    const selected = useMemo(
        () => proposals.find((p) => p.dedupe_sig === selectedSig) ?? null,
        [proposals, selectedSig],
    );
    // Drawer is linkable (?sig=) and closes on Escape; fixed overlay = no reflow.
    useEffect(() => {
        const url = new URL(window.location.href);
        if (selectedSig) url.searchParams.set("sig", selectedSig);
        else url.searchParams.delete("sig");
        window.history.replaceState(null, "", url);
    }, [selectedSig]);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setSelectedSig(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const onActionResult = (action: string, res: ImproveActionResponse) => {
        if (res.status === "ok") {
            const path = res.artifact_path ?? res.task_path;
            setActionInfo(`${action}: ok${path ? ` → ${path}` : ""}`);
            setActionError(null);
            queryClient.invalidateQueries({ queryKey: ["improve"] });
            queryClient.invalidateQueries({ queryKey: ["next-actions"] });
        } else {
            setActionError(`${action}: ${res.status}${res.message ? ` - ${res.message}` : ""}`);
            setActionInfo(null);
        }
    };

    const acceptMutation = useMutation({
        mutationFn: (sig: string) => api.improveAccept(sig),
        onSuccess: (res) => onActionResult("accept", res),
        onError: (err: Error) => { setActionError(err.message); setActionInfo(null); },
    });

    const rejectMutation = useMutation({
        mutationFn: ({ sig, reason }: { sig: string; reason: string | null }) =>
            api.improveReject(sig, reason),
        onSuccess: (res) => onActionResult("reject", res),
        onError: (err: Error) => { setActionError(err.message); setActionInfo(null); },
    });

    const verdictMutation = useMutation({
        mutationFn: ({ sig, verdict }: { sig: string; verdict: string }) =>
            api.improveSetVerdict(sig, verdict),
        onSuccess: (res) => onActionResult("verdict", res),
        onError: (err: Error) => { setActionError(err.message); setActionInfo(null); },
    });

    const agentActionMutation = useMutation({
        mutationFn: ({ sig, title }: { sig: string; title: string }) =>
            api.agentActionImplementProposal(sig, title),
        onMutate: ({ sig }) => {
            setAgentActionState({
                sig,
                status: "pending",
                message: "Queueing agent action...",
            });
            setActionError(null);
        },
        onSuccess: (res) => {
            const verb = res.deduped ? "already queued" : "queued";
            const message = `agent action ${verb}: ${res.action.id}`;
            setAgentActionState({
                sig: res.action.proposal_sig ?? "",
                status: "queued",
                message,
                actionId: res.action.id,
            });
            setActionInfo(`${message} -> ax agent-actions next --claim`);
            setActionError(null);
        },
        onError: (err: Error, vars) => {
            setAgentActionState({
                sig: vars?.sig ?? "",
                status: "error",
                message: err.message,
            });
            setActionError(err.message);
            setActionInfo(null);
        },
    });

    const anyPending = acceptMutation.isPending ||
        rejectMutation.isPending ||
        verdictMutation.isPending ||
        agentActionMutation.isPending;

    return (
        <section className="panel improve-route">
            <header className="improve-lead">
                <div>
                    <span className="next-action-eyebrow" style={{ color: "var(--green)" }}>
                        $ what's next
                    </span>
                    <h2 className="improve-headline">
                        <NextActionsHeadline />
                    </h2>
                    <p className="improve-sub">
                        Mined from your sessions - savings to route, fixes that recur, verdicts due.
                    </p>
                </div>
                <AnalysisBriefButton />
            </header>

            <NextActionsPanel handlers={{
                onReview: (sig) => setSelectedSig(sig),
                onVerdict: (sig, v) => verdictMutation.mutate({ sig, verdict: v }),
                pending: anyPending,
            }} />

            {query.error ? <div className="error">Error: {String(query.error)}</div> : null}
            {actionError ? <div className="error">{actionError}</div> : null}
            {actionInfo ? <div className="empty" style={{ color: "var(--green)" }}>{actionInfo}</div> : null}

            {selected ? createPortal(
                <>
                    <div className="proposal-drawer-scrim" onClick={() => setSelectedSig(null)} />
                    <aside
                        className="proposal-drawer"
                        role="dialog"
                        aria-modal="true"
                        aria-label={selected.title}
                    >
                        <button
                            type="button"
                            className="next-action-ghost proposal-drawer-close"
                            onClick={() => setSelectedSig(null)}
                        >
                            &#8592; close
                        </button>
                        <ProposalDetail
                            proposal={selected}
                            rejectReason={rejectReason}
                            onRejectReason={setRejectReason}
                            onAccept={() => acceptMutation.mutate(selected.dedupe_sig)}
                            onSendToAgent={() =>
                                agentActionMutation.mutate({
                                    sig: selected.dedupe_sig,
                                    title: selected.title,
                                })}
                            onReject={() => rejectMutation.mutate({ sig: selected.dedupe_sig, reason: rejectReason || null })}
                            onSetVerdict={(verdict) => verdictMutation.mutate({ sig: selected.dedupe_sig, verdict })}
                            pending={anyPending}
                            agentActionState={
                                agentActionState?.sig === selected.dedupe_sig
                                    ? agentActionState
                                    : null
                            }
                        />
                    </aside>
                </>,
                document.body,
            ) : null}

            <ExperimentsSection
                proposals={proposals}
                onOpen={(sig) => setSelectedSig(sig)}
            />

            <details className="improve-history">
            <summary style={{ cursor: "pointer" }}><strong>All proposals</strong> <span className="meta">{proposals.length} total - history and filters</span></summary>
            <div className="improve-registry-head">
                <span className="meta" title="Ranked by confidence × frequency - click a row for details">
                    {proposals.length} proposals · {filtered.length} shown
                </span>
                <div className="filters">
                    <label>
                        form{" "}
                        <select value={formFilter} onChange={(e) => setFormFilter(e.target.value as ProposalForm | "all")}>
                            {ALL_FORMS.map((f) => (<option key={f} value={f}>{f}</option>))}
                        </select>
                    </label>
                    <label>
                        status{" "}
                        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as ProposalStatus | "all")}>
                            {ALL_STATUSES.map((s) => (<option key={s} value={s}>{s}</option>))}
                        </select>
                    </label>
                </div>
            </div>

            {query.isLoading ? <div className="loading">Loading…</div> : null}

            {!query.isLoading && filtered.length === 0 ? (
                <div className="empty">No proposals match the current filters.</div>
            ) : null}

            <table className="skills">
                    <thead>
                        <tr>
                            <th>Freq</th>
                            <th>Form</th>
                            <th>Status</th>
                            <th>Exp. Status</th>
                            <th>Verdict</th>
                            <th>Title</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.map((p) => {
                            const verdict = p.experiment?.locked_verdict
                                ? `locked: ${p.experiment.locked_verdict}`
                                : p.experiment?.latest_checkpoint?.suggested
                                    ? `suggested: ${p.experiment.latest_checkpoint.suggested}`
                                    : p.status === "accepted" ? "pending"
                                    : "-";
                            return (
                                <tr
                                    key={p.dedupe_sig}
                                    onClick={() => setSelectedSig(p.dedupe_sig)}
                                    style={{
                                        cursor: "pointer",
                                        background: selected?.dedupe_sig === p.dedupe_sig ? "var(--track)" : undefined,
                                    }}
                                >
                                    <td style={{ textAlign: "right" }}>{p.frequency}</td>
                                    <td>{p.form}</td>
                                    <td><StatusPill status={p.status} /></td>
                                    <td>{p.experiment?.status
                                        ? <ExperimentStatusBadge status={p.experiment.status} />
                                        : <span className="meta">-</span>}
                                    </td>
                                    <td>{verdict}</td>
                                    <td>
                                        {(p.origin ?? "mined") === "agent"
                                            ? <span className="badge keep" style={{ marginRight: 6 }}>agent</span>
                                            : null}
                                        {p.title}
                                        {impactChipOf(p) ? (
                                            <span className="next-action-impact" style={{ marginLeft: 8 }}>
                                                {impactChipOf(p)}
                                            </span>
                                        ) : null}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </details>

            <details style={{ marginTop: 24 }}>
                <summary style={{ cursor: "pointer" }}><strong>Decision log</strong></summary>
                <DecisionsSection />
            </details>
        </section>
    );
}

function StatusPill({ status }: { status: string }) {
    const cls = status === "open" ? "keep" : status === "rejected" ? "archive" : "review";
    return <span className={`badge ${cls}`}>{status}</span>;
}

function ExperimentStatusBadge({ status }: { status: ExperimentStatus | string }) {
    const cls =
        status === "task_emitted" ? "review"
        : status === "scaffolded" ? "keep"
        : status === "regressed" ? "archive"
        : status === "retired" ? "archive"
        : "review";
    return <span className={`badge ${cls}`}>{status}</span>;
}

interface ProposalDetailProps {
    readonly proposal: ProposalDto;
    readonly rejectReason: string;
    readonly onRejectReason: (v: string) => void;
    readonly onAccept: () => void;
    readonly onSendToAgent: () => void;
    readonly onReject: () => void;
    readonly onSetVerdict: (verdict: string) => void;
    readonly pending: boolean;
    readonly agentActionState: AgentActionUiState | null;
}

const hasPayload = (p: ProposalDto): boolean =>
    Boolean(
        (p.form === "skill" && p.skill_payload) ||
        (p.form === "guidance" && p.guidance_payload) ||
        (p.form === "subagent" && p.subagent_payload) ||
        (p.form === "hook" && p.hook_payload) ||
        (p.form === "automation" && p.automation_payload),
    );

export function ProposalDetail({
    proposal,
    rejectReason,
    onRejectReason,
    onAccept,
    onSendToAgent,
    onReject,
    onSetVerdict,
    pending,
    agentActionState,
}: ProposalDetailProps) {
    const exp = proposal.experiment ?? null;
    const cp = exp?.latest_checkpoint ?? null;
    const isQueueingAgent = agentActionState?.status === "pending";
    const isQueuedForAgent = agentActionState?.status === "queued";
    return (
        <>
            <header className="proposal-head">
                <h3 className="proposal-title">{proposal.title}</h3>
                <span className="meta">
                    {proposal.form} · {proposal.origin ?? "mined"} · confidence {proposal.confidence}
                    {" · "}seen {proposal.frequency}x · {fmtTs(proposal.created_at)}
                </span>
            </header>

            <ImpactSection sig={proposal.dedupe_sig} experiment={exp} />

            <section className="proposal-section">
                <h4 className="proposal-section-label">why this fired</h4>
                <p className="proposal-prose">{proposal.hypothesis}</p>
                {proposal.reject_reason ? (
                    <p className="proposal-prose meta">rejected: {proposal.reject_reason}</p>
                ) : null}
            </section>

            {hasPayload(proposal) ? (
                <section className="proposal-section">
                    <h4 className="proposal-section-label">the fix</h4>
                    <PayloadView proposal={proposal} />
                </section>
            ) : null}

            <section className="proposal-section">
                <h4 className="proposal-section-label">the plan</h4>
                <LifecycleRail proposal={proposal} />
                {exp ? (
                    <dl className="kv" style={{ marginTop: 8 }}>
                        {exp.artifact_path ? (<><dt>Artifact</dt><dd><code>{exp.artifact_path}</code></dd></>) : null}
                        {exp.task_path && exp.status === "task_emitted"
                            ? (<><dt>Task path</dt><dd>{exp.task_path}</dd></>) : null}
                        {cp?.measured ? (
                            <>
                                <dt>Measured</dt>
                                <dd>{cp.measured.addressed} of {cp.measured.opportunities} opportunities addressed</dd>
                            </>
                        ) : null}
                    </dl>
                ) : null}
            </section>

            <div className="actions" style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}>
                {proposal.brief ? <CopyButton text={proposal.brief} /> : null}
                {proposal.status === "open" ? (
                    <>
                        <button
                            type="button"
                            className="badge keep"
                            disabled={pending}
                            onClick={onAccept}
                        >Accept & scaffold</button>
                        <button
                            type="button"
                            className="badge review"
                            disabled={pending || isQueuedForAgent}
                            onClick={onSendToAgent}
                        >{isQueueingAgent ? "Queueing..." : isQueuedForAgent ? "Queued for agent" : "Ask agent to apply"}</button>
                        <input
                            type="text"
                            placeholder="reject reason (optional)"
                            value={rejectReason}
                            onChange={(e) => onRejectReason(e.target.value)}
                            style={{ flex: 1, minWidth: 200 }}
                        />
                        <button
                            type="button"
                            className="badge archive"
                            disabled={pending}
                            onClick={onReject}
                        >Reject</button>
                    </>
                ) : proposal.status === "accepted" && exp && !exp.locked_verdict ? (
                    <>
                        <span className="meta">Lock verdict:</span>
                        {VERDICTS.map((v) => (
                            <button
                                key={v}
                                type="button"
                                className="badge review"
                                disabled={pending}
                                onClick={() => onSetVerdict(v)}
                            >{v}</button>
                        ))}
                    </>
                ) : (
                    <span className="meta">No actions available for status={proposal.status}.</span>
                )}
            </div>
            <AgentActionNotice state={agentActionState} />
        </>
    );
}

export function AgentActionNotice({ state }: { readonly state: AgentActionUiState | null }) {
    if (!state) return null;
    const isError = state.status === "error";
    return (
        <div
            className={`agent-action-notice ${isError ? "is-error" : "is-ok"}`}
            role={isError ? "alert" : "status"}
        >
            <strong>{state.status === "pending" ? "Queueing" : isError ? "Queue failed" : "Queued"}</strong>
            <span>{state.message}</span>
            {state.status === "queued" ? (
                <code>ax agent-actions next --claim</code>
            ) : null}
        </div>
    );
}

function PayloadView({ proposal }: { proposal: ProposalDto }) {
    if (proposal.form === "skill" && proposal.skill_payload) {
        return (
            <section className="panel" style={{ marginTop: 12 }}>
                <header><h4 style={{ margin: 0 }}>Skill payload</h4></header>
                <dl className="kv">
                    <dt>Trigger</dt><dd>{proposal.skill_payload.trigger_pattern}</dd>
                    <dt>Gap</dt><dd>{proposal.skill_payload.suspected_gap}</dd>
                    <dt>Behavior</dt><dd>{proposal.skill_payload.proposed_behavior}</dd>
                    {proposal.skill_payload.expected_impact
                        ? (<><dt>Impact</dt><dd>{proposal.skill_payload.expected_impact}</dd></>)
                        : null}
                </dl>
            </section>
        );
    }
    if (proposal.form === "guidance" && proposal.guidance_payload) {
        return (
            <section className="panel" style={{ marginTop: 12 }}>
                <header><h4 style={{ margin: 0 }}>Guidance payload</h4></header>
                <dl className="kv">
                    <dt>Target</dt><dd><code>{proposal.guidance_payload.file_target}</code></dd>
                    {proposal.guidance_payload.section
                        ? (<><dt>Section</dt><dd>{proposal.guidance_payload.section}</dd></>) : null}
                    <dt>Text</dt><dd>{proposal.guidance_payload.suggested_text}</dd>
                </dl>
            </section>
        );
    }
    if (proposal.form === "subagent" && proposal.subagent_payload) {
        return (
            <section className="panel" style={{ marginTop: 12 }}>
                <header><h4 style={{ margin: 0 }}>Subagent payload</h4></header>
                <dl className="kv">
                    <dt>Role</dt><dd>{proposal.subagent_payload.bounded_role}</dd>
                    <dt>Delegation</dt><dd>{proposal.subagent_payload.delegation_trigger}</dd>
                </dl>
            </section>
        );
    }
    if (proposal.form === "hook" && proposal.hook_payload) {
        return (
            <section className="panel" style={{ marginTop: 12 }}>
                <header><h4 style={{ margin: 0 }}>Hook payload</h4></header>
                <dl className="kv">
                    <dt>Event</dt><dd>{proposal.hook_payload.event_name}</dd>
                    <dt>Tool</dt><dd>{proposal.hook_payload.target_tool ?? "-"}</dd>
                    <dt>Command</dt><dd><code>{proposal.hook_payload.hook_command}</code></dd>
                    <SafetyFields payload={proposal.hook_payload} />
                </dl>
            </section>
        );
    }
    if (proposal.form === "automation" && proposal.automation_payload) {
        return (
            <section className="panel" style={{ marginTop: 12 }}>
                <header><h4 style={{ margin: 0 }}>Automation payload</h4></header>
                <dl className="kv">
                    <dt>Trigger</dt><dd>{proposal.automation_payload.trigger_signal}</dd>
                    <dt>Schedule</dt><dd>{proposal.automation_payload.schedule ?? "-"}</dd>
                    <dt>Action</dt><dd><code>{proposal.automation_payload.action}</code></dd>
                    <SafetyFields payload={proposal.automation_payload} />
                </dl>
            </section>
        );
    }
    return null;
}

function SafetyFields({
    payload,
}: {
    payload: {
        readonly recovery_path: string | null;
        readonly smoke_test_command: string | null;
        readonly disable_command: string | null;
        readonly failure_mode: string | null;
    };
}) {
    const missing = [
        payload.recovery_path ? null : "Recovery Path",
        payload.smoke_test_command ? null : "smoke test",
        payload.disable_command ? null : "disable switch",
        payload.failure_mode === "fail_open" || payload.failure_mode === "fail_closed" ? null : "failure mode",
    ].filter((item): item is string => item !== null);
    return (
        <>
            <dt>Safety</dt><dd>{missing.length > 0 ? `missing: ${missing.join(", ")}` : "complete"}</dd>
            <dt>Recovery</dt><dd>{payload.recovery_path ?? "-"}</dd>
            <dt>Smoke test</dt><dd>{payload.smoke_test_command ?? "-"}</dd>
            <dt>Disable</dt><dd>{payload.disable_command ?? "-"}</dd>
            <dt>Failure mode</dt><dd>{payload.failure_mode ?? "-"}</dd>
        </>
    );
}

/** Fetches the deep-analysis brief once and offers it as a copy action -
 *  paste into an agent session; findings return via `ax improve propose`. */
function AnalysisBriefButton() {
    const query = useQuery({
        queryKey: ["improve", "analyze-brief"],
        queryFn: () => api.improveAnalyzeBrief(),
        staleTime: Infinity,
    });
    if (!query.data) return null;
    return <CopyButton text={query.data.brief} label="Copy analysis brief" />;
}

/** Serif lead: counts what the loop found (shares the cached next-actions query). */
function NextActionsHeadline() {
    const query = useQuery({
        queryKey: ["next-actions"],
        queryFn: () => api.nextActions(),
        staleTime: 60_000,
    });
    const n = query.data?.cards.length;
    return <>{n === undefined ? "What's next" : `${n} actions waiting`}</>;
}

/** Projected impact - the centerpiece. Lazily fetched per proposal; once an
 *  experiment has measured checkpoints, the measurement shares the stage. */
function ImpactSection({ sig, experiment }: { readonly sig: string; readonly experiment: ExperimentDto | null }) {
    const query = useQuery({
        queryKey: ["improve", "impact", sig],
        queryFn: () => api.improveImpact(sig),
        staleTime: 10 * 60_000,
    });
    const impact = query.data?.impact;
    const measured = experiment?.latest_checkpoint?.measured ?? null;
    if (query.isLoading) return <div className="loading">Estimating impact&#8230;</div>;
    if (!impact) return null;
    return (
        <section className="proposal-impact">
            <span className="proposal-section-label">
                projected impact · <em>{impact.confidence}</em>
            </span>
            <strong className="proposal-impact-headline">{impact.headline}</strong>
            <p className="proposal-prose">{impact.detail}</p>
            {measured ? (
                <p className="proposal-prose">
                    <strong>measured so far:</strong> {measured.addressed} of {measured.opportunities} opportunities addressed
                </p>
            ) : null}
            <span className="proposal-impact-basis">basis: {impact.basis}</span>
        </section>
    );
}

/** The accept lifecycle: what actually happens, with the current stage lit. */
function LifecycleRail({ proposal }: { readonly proposal: ProposalDto }) {
    const exp = proposal.experiment ?? null;
    const hasCheckpoint = exp?.latest_checkpoint != null;
    const locked = exp?.locked_verdict != null;
    const stage = proposal.status === "open"
        ? 0
        : !exp || exp.status === "task_emitted"
        ? 1
        : !hasCheckpoint
        ? 2
        : !locked
        ? 2
        : 3;
    const stages = [
        { label: "accept", hint: "emits a task brief / scaffolds the artifact" },
        { label: "apply", hint: "your agent lands the change" },
        { label: "checkpoints", hint: "measured at +3/+10/+30 sessions" },
        { label: "verdict", hint: locked ? `locked: ${exp?.locked_verdict}` : "adopted / ignored / regressed" },
    ];
    return (
        <ol className="lifecycle-rail">
            {stages.map((s, i) => (
                <li key={s.label} className={i < stage ? "done" : i === stage ? "current" : ""} title={s.hint}>
                    <span className="lifecycle-dot" />
                    <span className="lifecycle-label">{s.label}</span>
                </li>
            ))}
        </ol>
    );
}
