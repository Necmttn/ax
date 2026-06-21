import { describe, expect, test } from "bun:test";
import type {
    RecallResponse,
    RecallHit,
    SessionViewPayload,
    SessionDetailPayload,
} from "@ax/lib/shared/dashboard-types";
import type { SessionRow } from "../dashboard/sessions-query.ts";
import {
    buildRecallNext,
    buildSessionsNext,
    buildSessionShowNext,
    sessionStudioLink,
    buildSkillsWeightedNext,
    buildSkillsByRoleNext,
    buildSkillsRolesNext,
    buildRolesNext,
    buildImproveProposalsNext,
} from "./next-links.ts";

const UUID_A = "019e2531-b552-7b53-a029-c780adbb6560";
const UUID_B = "019e9999-aaaa-7b53-a029-c780adbb6560";
const STUDIO_BASE = "http://localhost:4567/";

const hit = (over: Partial<RecallHit>): RecallHit => ({
    turn_id: "turn:1",
    session_id: UUID_A,
    project: "-Users-x-proj",
    source: "claude",
    cwd: "/Users/x/proj",
    role: "user",
    ts: "2026-06-09T02:00:00.000Z",
    snippet: "timeline vision",
    ...over,
});

const recallResponse = (
    hits: ReadonlyArray<RecallHit>,
    total = hits.length,
): RecallResponse => ({
    q: "timeline",
    hits,
    commits: [],
    skills: [],
    truncated: false,
    total_count: total,
    total_counts: { turn: total, commit: 0, skill: 0 },
    window: { offset: 0, limit: 50 },
});

const row = (over: Partial<SessionRow>): SessionRow => ({
    id: UUID_A,
    started_at: "2026-06-09T02:00:00.000Z",
    ended_at: null,
    source: "claude",
    project: "-Users-x-proj",
    cwd: "/Users/x/proj",
    repository: null,
    turn_count: 5,
    first_user_message: "hello",
    ...over,
});

const detail = (over: Partial<SessionDetailPayload>): SessionDetailPayload => ({
    overview: {
        id: UUID_A,
        project: "-Users-x-proj",
        cwd: "/Users/x/proj",
        model: null,
        source: "claude",
        started_at: "2026-06-09T02:00:00.000Z",
        ended_at: null,
    },
    top_skills: [],
    tool_calls: [],
    children: [],
    parent: null,
    agent_delegations: [],
    token_usage: null,
    ...over,
});

const view = (session: SessionDetailPayload): SessionViewPayload => ({
    session,
    expanded_subagents: [],
    by_role: null,
    compactions: [],
});

describe("buildRecallNext", () => {
    test("per-hit next includes session drill-in and Studio deeplink", () => {
        const { hits } = buildRecallNext(recallResponse([hit({})]), {
            requestedSources: ["turn"],
            studioBaseUrl: STUDIO_BASE,
        });
        expect(hits[0]?.next).toHaveLength(2);
        expect(hits[0]?.next?.[0]?.call?.tool).toBe("session_show");
        expect(hits[0]?.next?.[0]?.call?.arguments).toEqual({ sessionId: UUID_A });
        expect(hits[0]?.next?.[0]?.cmd).toBe(`ax sessions show ${UUID_A}`);
        expect(hits[0]?.next?.[1]?.url).toBe(`${STUDIO_BASE}sessions/${UUID_A}`);
        expect(hits[0]?.next?.[1]?.cmd).toBe(`open ${STUDIO_BASE}sessions/${UUID_A}`);
    });

    test("top-level next carries Studio deeplink for the top hit", () => {
        const { next } = buildRecallNext(recallResponse([hit({})]), {
            requestedSources: ["turn"],
            studioBaseUrl: STUDIO_BASE,
        });
        const studio = next.find((l) => l.ui?.group === "navigate");
        expect(studio?.url).toBe(`${STUDIO_BASE}sessions/${UUID_A}`);
    });

    test("top-level next carries resume cmd for claude hit with cwd", () => {
        const { next } = buildRecallNext(recallResponse([hit({})]), {
            requestedSources: ["turn"],
        });
        const resume = next.find((l) => l.ui?.group === "resume");
        expect(resume?.cmd).toBe(`cd /Users/x/proj && claude --resume ${UUID_A}`);
    });

    test("codex hit → codex resume cmd", () => {
        const { next } = buildRecallNext(
            recallResponse([hit({ source: "codex", session_id: UUID_B })]),
            { requestedSources: ["turn"] },
        );
        const resume = next.find((l) => l.ui?.group === "resume");
        expect(resume?.cmd).toBe(`codex resume ${UUID_B}`);
    });

    test("subagent hit → no resume link", () => {
        const { next } = buildRecallNext(
            recallResponse([
                hit({ source: "claude-subagent", session_id: "claude-subagent-abc" }),
            ]),
            { requestedSources: ["turn"] },
        );
        expect(next.find((l) => l.ui?.group === "resume")).toBeUndefined();
    });

    test("resume links dedupe by session and cap at 2 distinct sessions", () => {
        const { next } = buildRecallNext(
            recallResponse([
                hit({}),
                hit({}),
                hit({ session_id: UUID_B }),
                hit({ session_id: "019e3333-b552-7b53-a029-c780adbb6560" }),
            ]),
            { requestedSources: ["turn"] },
        );
        expect(next.filter((l) => l.ui?.group === "resume")).toHaveLength(2);
    });

    test("empty result teaches broaden + sessions_around", () => {
        const { next } = buildRecallNext(recallResponse([], 0), {
            requestedSources: ["turn"],
        });
        expect(next.length).toBeGreaterThanOrEqual(2);
        const tools = next.map((l) => l.call?.tool);
        expect(tools).toContain("recall");
        expect(tools).toContain("sessions_around");
    });

    test("thin results from subset sources suggest broadening", () => {
        const { next } = buildRecallNext(recallResponse([hit({})], 1), {
            requestedSources: ["turn"],
        });
        const broaden = next.find((l) => l.call?.tool === "recall");
        expect(broaden?.call?.arguments).toEqual({
            q: "timeline",
            sources: ["turn", "commit", "skill"],
        });
    });

    test("all sources requested + results → no broaden link", () => {
        const { next } = buildRecallNext(recallResponse([hit({})], 5), {
            requestedSources: ["turn", "commit", "skill"],
        });
        expect(next.find((l) => l.call?.tool === "recall")).toBeUndefined();
    });
});

describe("buildSessionsNext", () => {
    test("per-row drill-in + Studio deeplink + top resume", () => {
        const { sessions, next } = buildSessionsNext([row({})], {
            studioBaseUrl: STUDIO_BASE,
        });
        expect(sessions[0]?.next?.[0]?.call?.tool).toBe("session_show");
        expect(sessions[0]?.next?.[1]?.url).toBe(`${STUDIO_BASE}sessions/${UUID_A}`);
        const resume = next.find((l) => l.ui?.group === "resume");
        expect(resume?.cmd).toBe(`cd /Users/x/proj && claude --resume ${UUID_A}`);
    });

    test("top-level next carries Studio deeplink for the newest session", () => {
        const { next } = buildSessionsNext([row({})], {
            studioBaseUrl: STUDIO_BASE,
        });
        const studio = next.find((l) => l.ui?.group === "navigate");
        expect(studio?.url).toBe(`${STUDIO_BASE}sessions/${UUID_A}`);
    });

    test("pi/opencode/cursor rows get no resume link", () => {
        const { next } = buildSessionsNext([
            row({ source: "pi" }),
            row({ source: "opencode", id: UUID_B }),
        ]);
        expect(next.filter((l) => l.ui?.group === "resume")).toHaveLength(0);
    });

    test("non-empty window suggests the churn rollup", () => {
        const { next } = buildSessionsNext([row({})], { project: "/Users/x/proj" });
        const churn = next.find((l) => l.cmd?.includes("sessions churn"));
        expect(churn?.cmd).toBe('ax sessions churn --project="/Users/x/proj"');
    });

    test("non-empty window without project suggests bare churn", () => {
        const { next } = buildSessionsNext([row({})]);
        const churn = next.find((l) => l.cmd?.includes("sessions churn"));
        expect(churn?.cmd).toBe("ax sessions churn");
    });

    test("empty window has no churn link", () => {
        const { next } = buildSessionsNext([], { date: "2026-06-09", days: 3 });
        expect(next.find((l) => l.cmd?.includes("sessions churn"))).toBeUndefined();
    });

    test("empty window with date teaches widening", () => {
        const { next } = buildSessionsNext([], { date: "2026-06-09", days: 3 });
        const widen = next.find((l) => l.call?.tool === "sessions_around");
        expect(widen?.call?.arguments).toEqual({ date: "2026-06-09", days: 6 });
    });

    test("empty window with project filter teaches dropping it", () => {
        const { next } = buildSessionsNext([], {
            date: "2026-06-09",
            days: 3,
            project: "-Users-x-proj",
        });
        expect(next).toHaveLength(2);
    });
});

describe("buildSessionShowNext", () => {
    test("claude session → resume link first", () => {
        const next = buildSessionShowNext(view(detail({})), {
            studioBaseUrl: STUDIO_BASE,
        });
        expect(next[0]?.cmd).toBe(`cd /Users/x/proj && claude --resume ${UUID_A}`);
        expect(next.find((l) => l.ui?.group === "navigate")?.url).toBe(
            `${STUDIO_BASE}sessions/${UUID_A}`,
        );
    });

    test("subagent session → parent link, no resume", () => {
        const next = buildSessionShowNext(
            view(
                detail({
                    overview: {
                        id: "claude-subagent-abc",
                        project: null,
                        cwd: null,
                        model: null,
                        source: "claude-subagent",
                        started_at: null,
                        ended_at: null,
                    },
                    parent: {
                        session_id: UUID_A,
                        project: null,
                        started_at: null,
                        nickname: null,
                        tool: null,
                        ts: null,
                    },
                }),
            ),
            { studioBaseUrl: STUDIO_BASE },
        );
        expect(next.find((l) => l.ui?.group === "resume")).toBeUndefined();
        expect(next[0]?.call?.arguments).toEqual({ sessionId: UUID_A });
        expect(next[0]?.description).toContain("parent");
        expect(next.find((l) => l.ui?.group === "navigate")?.url).toBe(
            `${STUDIO_BASE}sessions/claude-subagent-abc`,
        );
    });

    test("children unexpanded → expand-all link", () => {
        const next = buildSessionShowNext(
            view(
                detail({
                    children: [
                        {
                            session_id: "claude-subagent-x",
                            project: null,
                            started_at: null,
                            nickname: null,
                            tool: null,
                            ts: null,
                        },
                    ],
                }),
            ),
        );
        const expand = next.find((l) => l.call?.arguments.expandAll === true);
        expect(expand?.cmd).toBe(`ax sessions show ${UUID_A} --all`);
    });

    test("no overview → empty next", () => {
        const next = buildSessionShowNext(view(detail({ overview: null })));
        expect(next).toHaveLength(0);
    });
});

describe("sessionStudioLink", () => {
    test("builds a default localhost Studio URL when no active base is supplied", () => {
        const link = sessionStudioLink(`session:\`${UUID_A}\``);
        expect(link.url).toBe(`http://localhost:1738/sessions/${UUID_A}`);
        expect(link.cmd).toBe(`open http://localhost:1738/sessions/${UUID_A}`);
    });

    test("uses the active Studio base URL when supplied", () => {
        const link = sessionStudioLink(UUID_A, { studioBaseUrl: STUDIO_BASE });
        expect(link.url).toBe(`${STUDIO_BASE}sessions/${UUID_A}`);
    });
});

describe("buildSkillsWeightedNext", () => {
    const wrow = {
        skill_id: "skill:tdd",
        skill_name: "tdd",
        invocations: 10,
        session_count: 4,
        roles: [],
        weight: 1,
        score: 10,
        median_recovery_ms: null,
    };

    test("unclassified skills → classify cmd; top row → roles link", () => {
        const next = buildSkillsWeightedNext({
            rows: [wrow],
            doctor: { unclassified_count: 7, threshold: 5, advice: "classify" },
        });
        expect(next[0]?.cmd).toBe("ax skills classify");
        expect(next[1]?.call?.tool).toBe("skills_roles");
        expect(next[1]?.call?.arguments).toEqual({ skill: "tdd" });
    });

    test("clean doctor + no rows → empty next", () => {
        const next = buildSkillsWeightedNext({
            rows: [],
            doctor: { unclassified_count: 0, threshold: 5, advice: null },
        });
        expect(next).toHaveLength(0);
    });
});

describe("buildSkillsByRoleNext", () => {
    test("role not found → roles teaching link", () => {
        const next = buildSkillsByRoleNext({ rows: [], found: false }, "nope");
        expect(next[0]?.call?.tool).toBe("roles");
        expect(next[0]?.cmd).toBe("ax roles");
    });

    test("rows → roles-of-top-skill link", () => {
        const next = buildSkillsByRoleNext(
            {
                rows: [
                    {
                        skill_id: "skill:tdd",
                        skill_name: "tdd",
                        source: "manual",
                        confidence: 1,
                        rationale: null,
                        invocations: 9,
                    },
                ],
                found: true,
            },
            "verifier",
        );
        expect(next[0]?.call?.arguments).toEqual({ skill: "tdd" });
    });
});

describe("buildSkillsRolesNext", () => {
    test("unknown skill → recall-the-catalog teaching link", () => {
        const next = buildSkillsRolesNext({ rows: [], skillExists: false }, "tdx");
        expect(next[0]?.call?.tool).toBe("recall");
        expect(next[0]?.call?.arguments).toEqual({ q: "tdx", sources: ["skill"] });
    });

    test("top role → skills_by_role link", () => {
        const next = buildSkillsRolesNext(
            {
                rows: [
                    {
                        role_name: "verifier",
                        role_weight: 2,
                        source: "manual",
                        confidence: 1,
                        edge_weight_override: null,
                        rationale: null,
                        since: null,
                    },
                ],
                skillExists: true,
            },
            "tdd",
        );
        expect(next[0]?.call?.tool).toBe("skills_by_role");
        expect(next[0]?.cmd).toBe("ax skills by-role verifier");
    });
});

describe("buildRolesNext", () => {
    test("links into the largest role", () => {
        const next = buildRolesNext({
            rows: [
                { name: "verifier", weight: 2, skill_count: 3 },
                { name: "scout", weight: 1, skill_count: 9 },
            ],
        });
        expect(next[0]?.call?.arguments).toEqual({ role: "scout" });
    });
});

describe("buildImproveProposalsNext", () => {
    test("first proposal → show link + cmd-only accept", () => {
        const next = buildImproveProposalsNext([
            { sig: "abc123", title: "Add a guard hook" },
        ]);
        const show = next.find((l) => l.call?.tool === "improve_show");
        expect(show?.call?.arguments).toEqual({ sigOrId: "abc123" });
        const accept = next.find((l) => l.cmd === "ax improve accept abc123");
        expect(accept?.call).toBeUndefined(); // mutating - cmd-only, never MCP
    });

    test("empty shortlist → widen-status teaching link", () => {
        const next = buildImproveProposalsNext([]);
        expect(next[0]?.call?.arguments).toEqual({ status: "all" });
    });
});
