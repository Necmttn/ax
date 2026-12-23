import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProposalDto } from "@ax/lib/shared/dashboard-types";
import { AgentActionNotice, ProposalDetail, type AgentActionUiState } from "./improve.tsx";

const proposal = (overrides: Partial<ProposalDto> = {}): ProposalDto => ({
    id: "proposal:skill__abc",
    dedupe_sig: "skill__abc",
    form: "skill",
    title: "Post-feature verification checklist",
    hypothesis: "Feature work should finish with a focused verification pass.",
    frequency: 12,
    confidence: "high",
    status: "open",
    reject_reason: null,
    created_at: "2026-06-19T00:00:00.000Z",
    origin: "agent",
    experiment: null,
    ...overrides,
});

const renderDetail = (state: AgentActionUiState | null) => {
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false },
        },
    });
    return renderToStaticMarkup(
        <QueryClientProvider client={client}>
            <ProposalDetail
                proposal={proposal()}
                rejectReason=""
                onRejectReason={() => {}}
                onAccept={() => {}}
                onSendToAgent={() => {}}
                onReject={() => {}}
                onSetVerdict={() => {}}
                pending={state?.status === "pending"}
                agentActionState={state}
            />
        </QueryClientProvider>,
    );
};

describe("Improve proposal agent action feedback", () => {
    test("renders queued feedback inside the proposal detail", () => {
        const html = renderDetail({
            sig: "skill__abc",
            status: "queued",
            message: "agent action queued: implement_proposal-123",
            actionId: "implement_proposal-123",
        });

        expect(html).toContain("Queued for agent");
        expect(html).toContain('disabled=""');
        expect(html).toContain("agent action queued: implement_proposal-123");
        expect(html).toContain("ax agent-actions next --claim");
        expect(html).toContain('role="status"');
    });

    test("renders queue failures as alerts", () => {
        const html = renderToStaticMarkup(
            <AgentActionNotice
                state={{
                    sig: "skill__abc",
                    status: "error",
                    message: "daemon rejected request",
                }}
            />,
        );

        expect(html).toContain("Queue failed");
        expect(html).toContain("daemon rejected request");
        expect(html).toContain('role="alert"');
    });
});
