# Claude Harness Analytics Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Improve ax's Claude harness analytics while aligning it with the shared Claude/Codex harness roadmap: enable currently-missed Claude Code telemetry, then project provider-specific evidence into shared run context, tool lifecycle, surface, task/subagent, artifact, config, SDK, and docs-drift facts.

**Architecture:** Ship this as independently testable slices. The first two tasks reuse the existing OTLP receiver, `otel_log_event` table, and correlation pass; the next tasks create provider-neutral projections (`harness_run_context`, `harness_tool_event`, and surface classification) so Claude and Codex can be compared directly; later tasks add Claude-specific ingest that feeds the same shared shapes.

**Tech Stack:** Bun >=1.3, TypeScript strict, `effect@beta`, SurrealDB 3.x, `bun:test`, existing ax ingest stage registry and OTLP modules.

**Research sources:**
- `docs/superpowers/reports/2026-06-17-claude-code-docs-harness-analytics.md`
- `/Users/necmttn/Projects/ax/.claude/worktrees/codex-docs-analytics/docs/research/2026-06-17-codex-docs-analytics-audit.md`
- `/Users/necmttn/Projects/ax/.claude/worktrees/codex-docs-analytics/docs/superpowers/reports/2026-06-17-shared-harness-analytics-roadmap.md`

---

## File Structure

- Modify `apps/axctl/src/otel/install-config.ts`: add Claude Code log export config and opt-in trace config helpers.
- Modify `apps/axctl/src/otel/install-config.test.ts`: assert Claude metrics, logs, trace opt-in, idempotency, and sensitive defaults.
- Modify `apps/axctl/src/otel/normalize.ts`: broaden Claude log allowlist and keep log normalization fail-open.
- Modify `apps/axctl/src/otel/normalize.test.ts`: add Claude log fixtures for tool result, API request, permission, MCP, hook, and compaction events.
- Create `apps/axctl/src/otel/log-event-projection.ts`: project selected `otel_log_event.attrs` into typed query-friendly fields without a schema migration.
- Create `apps/axctl/src/otel/log-event-projection.test.ts`: unit coverage for projection edge cases.
- Create `apps/axctl/src/queries/harness-run-context.ts`: derive shared run context facts from OTLP attrs and transcript fallbacks.
- Create `apps/axctl/src/queries/harness-run-context.test.ts`: unit coverage for Codex conversation-starts attrs and Claude fallback attrs.
- Create `apps/axctl/src/queries/harness-tool-events.ts`: derive shared tool decision/result facts from provider log events.
- Create `apps/axctl/src/queries/harness-tool-events.test.ts`: unit coverage for Codex and Claude tool decision/result events.
- Create `apps/axctl/src/queries/harness-surface.ts`: classify provider-specific runtime attrs into shared `surface`, `entrypoint`, and `deployment_provider` values.
- Create `apps/axctl/src/queries/harness-surface.test.ts`: classifier fixtures for Claude SDK/Desktop/cloud and Codex CLI/exec/app-server/GitHub Action.
- Modify `apps/axctl/src/ingest/plans.ts`: add Claude Task tool normalization beside TodoWrite.
- Modify `apps/axctl/src/ingest/plans.test.ts`: cover TaskCreate, TaskUpdate, deleted tasks, and defensive task id aliases.
- Modify `apps/axctl/src/ingest/transcripts.ts`: route TaskCreate and TaskUpdate through existing plan snapshot writing.
- Modify `apps/axctl/src/ingest/transcripts.test.ts`: transcript extraction test for Task tools.
- Create `apps/axctl/src/otel/span-rollup.ts`: derive prompt/tool/request latency facts from stored spans.
- Create `apps/axctl/src/otel/span-rollup.test.ts`: unit coverage for duration and parent/child rollups.
- Create `apps/axctl/src/ingest/claude-sidecars.ts`: metadata-only discovery for `.claude` sidecars.
- Create `apps/axctl/src/ingest/claude-sidecars.test.ts`: filesystem fixture tests.
- Modify `apps/axctl/src/ingest/stage/registry.ts`: register `claude-sidecars`.
- Modify `packages/schema/src/schema.surql`: add metadata tables for sidecars and config inventory.
- Create `apps/axctl/src/ingest/claude-config.ts`: parse typed safe metadata from settings, permissions, hooks, MCP, output styles, rules, workflows, and instruction files.
- Create `apps/axctl/src/ingest/claude-config.test.ts`: parse fixtures for settings and permissions.
- Modify `apps/axctl/src/ingest/provider-events.ts`: represent SDK entrypoint labels without changing the `claude` provider.
- Create `apps/axctl/src/sdk/session-store.ts`: ax-facing SessionStore append payload types and key helpers.
- Create `apps/axctl/src/sdk/session-store.test.ts`: key normalization tests.
- Create `scripts/check-harness-docs-drift.ts`: diff official Claude and Codex docs indexes against watched harness-affecting pages.
- Create `scripts/check-harness-docs-drift.test.ts`: parser tests using local Claude and Codex index fixtures.
- Modify `package.json`: add `check:harness-docs`.

---

## Shared Roadmap Alignment

The Codex audit and shared roadmap change the implementation target in three ways:

- Use shared fact shapes first. Claude-specific code should project into `harness_run_context`, `harness_tool_event`, and shared artifact/config/task concepts whenever possible.
- Keep provider-specific ingestion at the edges. Claude and Codex will have different docs, attrs, sidecars, and hosted APIs, but comparison queries should consume common fields.
- Avoid duplicating analytics views. A Claude-only query is acceptable while bootstrapping, but the durable endpoint should be provider-neutral unless the source data is truly unique to Claude.

Execution order:

1. Task 1: Claude log export parity.
2. Task 2: Claude log allowlist parity plus a thin projection helper.
3. Task 2C: shared surface classifier.
4. Task 2A: shared `harness_run_context`.
5. Task 2B: shared `harness_tool_event`.
6. Existing Task 3 onward: Claude-specific task tools, traces, sidecars, config, SDK, and docs drift, adjusted to feed the shared tables.

---

## Task 1: Enable Claude Code OTLP Logs in Install Config

**Files:**
- Modify: `apps/axctl/src/otel/install-config.ts`
- Modify: `apps/axctl/src/otel/install-config.test.ts`

- [ ] **Step 1: Write the failing test**

Append this test inside `describe("install-config", () => { ... })` in `apps/axctl/src/otel/install-config.test.ts`:

```ts
    test("adds CC OTLP logs endpoint without sensitive content flags", () => {
        const next = applyClaudeOtelEnv({}, ENDPOINT);
        expect(next.env.OTEL_LOGS_EXPORTER).toBe("otlp");
        expect(next.env.OTEL_EXPORTER_OTLP_LOGS_PROTOCOL).toBe("http/json");
        expect(next.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT).toBe(`${ENDPOINT}/v1/logs`);
        expect(next.env.OTEL_LOG_USER_PROMPTS).toBeUndefined();
        expect(next.env.OTEL_LOG_TOOL_CONTENT).toBeUndefined();
        expect(next.env.OTEL_LOG_RAW_API_BODIES).toBeUndefined();
    });
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts
```

Expected: FAIL because `OTEL_LOGS_EXPORTER` and log endpoint env vars are absent.

- [ ] **Step 3: Implement minimal log config**

Replace the `CC_ENV` definition in `apps/axctl/src/otel/install-config.ts` with this:

```ts
const trimEndpoint = (endpoint: string): string => endpoint.replace(/\/+$/, "");

const CC_ENV = (endpoint: string): Record<string, string> => {
    const base = trimEndpoint(endpoint);
    return {
        CLAUDE_CODE_ENABLE_TELEMETRY: "1",
        OTEL_METRICS_EXPORTER: "otlp",
        OTEL_LOGS_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_ENDPOINT: base,
        OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${base}/v1/logs`,
    };
};
```

- [ ] **Step 4: Run focused verification**

Run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/axctl/src/otel/install-config.ts apps/axctl/src/otel/install-config.test.ts
git commit -m "feat(otel): enable claude log export"
```

---

## Task 2: Broaden Claude Log Allowlist and Add Typed Projection

**Files:**
- Modify: `apps/axctl/src/otel/normalize.ts`
- Modify: `apps/axctl/src/otel/normalize.test.ts`
- Create: `apps/axctl/src/otel/log-event-projection.ts`
- Create: `apps/axctl/src/otel/log-event-projection.test.ts`

- [ ] **Step 1: Write failing allowlist coverage**

Append this test to `apps/axctl/src/otel/normalize.test.ts`:

```ts
describe("normalizeLogs Claude Code events", () => {
    const claudePayload = {
        resourceLogs: [{
            resource: { attributes: [{ key: "service.name", value: { stringValue: "claude-code" } }] },
            scopeLogs: [{
                logRecords: [
                    {
                        observedTimeUnixNano: "1781697600000000000",
                        attributes: [
                            { key: "event.name", value: { stringValue: "claude_code.tool_result" } },
                            { key: "session.id", value: { stringValue: "s1" } },
                            { key: "tool_name", value: { stringValue: "Bash" } },
                            { key: "tool_use_id", value: { stringValue: "toolu_1" } },
                            { key: "success", value: { stringValue: "true" } },
                            { key: "duration_ms", value: { intValue: "125" } },
                        ],
                    },
                    {
                        observedTimeUnixNano: "1781697601000000000",
                        attributes: [
                            { key: "event.name", value: { stringValue: "claude_code.api_request" } },
                            { key: "session.id", value: { stringValue: "s1" } },
                            { key: "model", value: { stringValue: "claude-opus-4-5" } },
                            { key: "input_token_count", value: { intValue: "10" } },
                            { key: "output_token_count", value: { intValue: "4" } },
                            { key: "duration_ms", value: { intValue: "900" } },
                        ],
                    },
                    {
                        observedTimeUnixNano: "1781697602000000000",
                        attributes: [
                            { key: "event.name", value: { stringValue: "claude_code.compaction" } },
                            { key: "session.id", value: { stringValue: "s1" } },
                            { key: "pre_tokens", value: { intValue: "120000" } },
                            { key: "post_tokens", value: { intValue: "24000" } },
                        ],
                    },
                    {
                        observedTimeUnixNano: "1781697603000000000",
                        attributes: [
                            { key: "event.name", value: { stringValue: "claude_code.debug_noise" } },
                            { key: "session.id", value: { stringValue: "s1" } },
                        ],
                    },
                ],
            }],
        }],
    };

    test("keeps useful Claude events and drops non-allowlisted events", () => {
        const rows = normalizeLogs(claudePayload as never);
        expect(rows.map((row) => row.event_name)).toEqual([
            "claude_code.tool_result",
            "claude_code.api_request",
            "claude_code.compaction",
        ]);
        expect(rows[0]!.session_id).toBe("s1");
        expect(rows[1]!.model).toBe("claude-opus-4-5");
        expect(rows[1]!.input_tokens).toBe(10);
        expect(rows[1]!.output_tokens).toBe(4);
    });
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
bun test apps/axctl/src/otel/normalize.test.ts
```

Expected: FAIL because these Claude event names are not in the allowlist.

- [ ] **Step 3: Expand the Claude allowlist**

In `apps/axctl/src/otel/normalize.ts`, replace the `claude: new Set([...])` entry with:

```ts
    claude: new Set([
        "claude_code.tool_decision",
        "claude_code.skill_activated",
        "claude_code.user_prompt",
        "claude_code.api_error",
        "claude_code.tool_result",
        "claude_code.api_request",
        "claude_code.api_refusal",
        "claude_code.permission_mode_changed",
        "claude_code.mcp_server_connection",
        "claude_code.plugin_installed",
        "claude_code.plugin_loaded",
        "claude_code.hook_registered",
        "claude_code.hook_execution_start",
        "claude_code.hook_execution_complete",
        "claude_code.hook_plugin_metrics",
        "claude_code.compaction",
        "claude_code.auth",
        "claude_code.internal_error",
        "claude_code.api_retries_exhausted",
        "claude_code.feedback_survey",
    ]),
```

- [ ] **Step 4: Create projection tests**

Create `apps/axctl/src/otel/log-event-projection.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { projectClaudeLogEvent } from "./log-event-projection.ts";
import type { OtelLogEventRow } from "./rows.ts";

const row = (event_name: string, attrs: Record<string, string | number | boolean>): OtelLogEventRow => ({
    harness: "claude",
    event_name,
    session_id: "s1",
    model: null,
    input_tokens: null,
    output_tokens: null,
    reasoning_tokens: null,
    cached_tokens: null,
    tool_tokens: null,
    duration_ms: null,
    status_code: null,
    attrs: JSON.stringify(attrs),
    observed_at: new Date("2026-06-17T00:00:00Z"),
});

describe("projectClaudeLogEvent", () => {
    test("projects tool result fields", () => {
        const projected = projectClaudeLogEvent(row("claude_code.tool_result", {
            "event.sequence": 7,
            "prompt.id": "prompt-1",
            tool_name: "Bash",
            tool_use_id: "toolu_1",
            success: "true",
            duration_ms: 25,
        }));
        expect(projected).toEqual({
            eventName: "claude_code.tool_result",
            promptId: "prompt-1",
            eventSequence: 7,
            toolUseId: "toolu_1",
            toolName: "Bash",
            decision: null,
            decisionSource: null,
            success: true,
            mcpServerScope: null,
            pluginScope: null,
            preTokens: null,
            postTokens: null,
        });
    });

    test("returns null typed fields when attrs are absent or malformed", () => {
        const projected = projectClaudeLogEvent({ ...row("claude_code.compaction", {}), attrs: "{" });
        expect(projected.promptId).toBeNull();
        expect(projected.eventSequence).toBeNull();
        expect(projected.preTokens).toBeNull();
        expect(projected.postTokens).toBeNull();
    });
});
```

- [ ] **Step 5: Create projection helper**

Create `apps/axctl/src/otel/log-event-projection.ts`:

```ts
import type { OtelLogEventRow } from "./rows.ts";

export interface ClaudeLogEventProjection {
    readonly eventName: string;
    readonly promptId: string | null;
    readonly eventSequence: number | null;
    readonly toolUseId: string | null;
    readonly toolName: string | null;
    readonly decision: string | null;
    readonly decisionSource: string | null;
    readonly success: boolean | null;
    readonly mcpServerScope: string | null;
    readonly pluginScope: string | null;
    readonly preTokens: number | null;
    readonly postTokens: number | null;
}

const parseAttrs = (attrs: string | null): Record<string, unknown> => {
    if (!attrs) return {};
    try {
        const parsed: unknown = JSON.parse(attrs);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        return {};
    }
};

const str = (value: unknown): string | null =>
    typeof value === "string" && value.length > 0 ? value : null;

const num = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) {
        return Number(value);
    }
    return null;
};

const bool = (value: unknown): boolean | null => {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return null;
};

export const projectClaudeLogEvent = (row: OtelLogEventRow): ClaudeLogEventProjection => {
    const attrs = parseAttrs(row.attrs);
    return {
        eventName: row.event_name,
        promptId: str(attrs["prompt.id"]),
        eventSequence: num(attrs["event.sequence"]),
        toolUseId: str(attrs.tool_use_id),
        toolName: str(attrs.tool_name),
        decision: str(attrs.decision),
        decisionSource: str(attrs.source),
        success: bool(attrs.success),
        mcpServerScope: str(attrs.mcp_server_scope),
        pluginScope: str(attrs["plugin.scope"]),
        preTokens: num(attrs.pre_tokens),
        postTokens: num(attrs.post_tokens),
    };
};
```

- [ ] **Step 6: Run focused verification**

Run:

```bash
bun test apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/axctl/src/otel/normalize.ts apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.ts apps/axctl/src/otel/log-event-projection.test.ts
git commit -m "feat(otel): project claude log events"
```

---

## Task 2A: Add Shared Harness Run Context Projection

**Files:**
- Modify: `packages/schema/src/schema.surql`
- Modify: `apps/axctl/src/queries/insights.ts`
- Create: `apps/axctl/src/queries/harness-run-context.ts`
- Create: `apps/axctl/src/queries/harness-run-context.test.ts`

- [ ] **Step 1: Add schema table**

Add this near the other telemetry-derived tables in `packages/schema/src/schema.surql`:

```surql
DEFINE TABLE harness_run_context SCHEMAFULL;
DEFINE FIELD session             ON harness_run_context TYPE record<session>;
DEFINE FIELD harness             ON harness_run_context TYPE string;
DEFINE FIELD surface             ON harness_run_context TYPE option<string>;
DEFINE FIELD entrypoint          ON harness_run_context TYPE option<string>;
DEFINE FIELD deployment_provider ON harness_run_context TYPE option<string>;
DEFINE FIELD auth_mode           ON harness_run_context TYPE option<string>;
DEFINE FIELD model_provider      ON harness_run_context TYPE option<string>;
DEFINE FIELD model               ON harness_run_context TYPE option<string>;
DEFINE FIELD reasoning_effort    ON harness_run_context TYPE option<string>;
DEFINE FIELD reasoning_summary   ON harness_run_context TYPE option<string>;
DEFINE FIELD approval_policy     ON harness_run_context TYPE option<string>;
DEFINE FIELD sandbox_policy      ON harness_run_context TYPE option<string>;
DEFINE FIELD permission_profile  ON harness_run_context TYPE option<string>;
DEFINE FIELD web_search_mode     ON harness_run_context TYPE option<string>;
DEFINE FIELD mcp_servers         ON harness_run_context TYPE option<string>;
DEFINE FIELD app_version         ON harness_run_context TYPE option<string>;
DEFINE FIELD terminal_type       ON harness_run_context TYPE option<string>;
DEFINE FIELD source_event        ON harness_run_context TYPE option<record<otel_log_event>>;
DEFINE FIELD attrs               ON harness_run_context TYPE option<string>;
DEFINE FIELD observed_at         ON harness_run_context TYPE datetime;
DEFINE INDEX IF NOT EXISTS harness_run_context_session ON harness_run_context FIELDS session;
DEFINE INDEX IF NOT EXISTS harness_run_context_harness ON harness_run_context FIELDS harness;
```

- [ ] **Step 2: Register schema table in insights inventory**

Add this to `SCHEMA_TABLES` in `apps/axctl/src/queries/insights.ts`:

```ts
    { table: "harness_run_context", stage: "active", note: "Shared run context projection from transcript and OTLP startup events." },
```

- [ ] **Step 3: Write failing projection tests**

Create `apps/axctl/src/queries/harness-run-context.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { projectHarnessRunContext } from "./harness-run-context.ts";
import type { OtelLogEventRow } from "../otel/rows.ts";

const logRow = (
    harness: string,
    event_name: string,
    attrs: Record<string, unknown>,
): OtelLogEventRow => ({
    harness,
    event_name,
    session_id: typeof attrs["session.id"] === "string"
        ? attrs["session.id"]
        : typeof attrs["conversation.id"] === "string"
            ? attrs["conversation.id"]
            : "s1",
    model: typeof attrs.model === "string" ? attrs.model : null,
    input_tokens: null,
    output_tokens: null,
    reasoning_tokens: null,
    cached_tokens: null,
    tool_tokens: null,
    duration_ms: null,
    status_code: null,
    attrs: JSON.stringify(attrs),
    observed_at: new Date("2026-06-17T00:00:00Z"),
});

describe("projectHarnessRunContext", () => {
    test("projects Codex conversation_starts attrs", () => {
        const context = projectHarnessRunContext(logRow("codex", "codex.conversation_starts", {
            "conversation.id": "c1",
            model: "gpt-5.5",
            reasoning_effort: "high",
            reasoning_summary: "auto",
            approval_policy: "on-request",
            sandbox_policy: "workspace-write",
            mcp_servers: "github,linear",
            auth_mode: "chatgpt",
            originator: "codex_exec",
            "terminal.type": "vscode",
            "app.version": "1.2.3",
        }));
        expect(context).toMatchObject({
            sessionId: "c1",
            harness: "codex",
            model: "gpt-5.5",
            reasoningEffort: "high",
            approvalPolicy: "on-request",
            sandboxPolicy: "workspace-write",
            authMode: "chatgpt",
            entrypoint: "local-noninteractive",
            surface: "exec",
        });
    });

    test("projects Claude event attrs without Codex-specific fields", () => {
        const context = projectHarnessRunContext(logRow("claude", "claude_code.api_request", {
            "session.id": "s1",
            model: "claude-opus-4-5",
            "app.version": "2.0.0",
            "permission.mode": "acceptEdits",
            "entrypoint": "sdk",
        }));
        expect(context).toMatchObject({
            sessionId: "s1",
            harness: "claude",
            model: "claude-opus-4-5",
            permissionProfile: "acceptEdits",
            appVersion: "2.0.0",
            entrypoint: "embedded-sdk",
            surface: "sdk",
        });
    });
});
```

- [ ] **Step 4: Create projection helper**

Create `apps/axctl/src/queries/harness-run-context.ts`:

```ts
import type { OtelLogEventRow } from "../otel/rows.ts";
import { classifyHarnessSurface } from "./harness-surface.ts";

export interface HarnessRunContextProjection {
    readonly sessionId: string | null;
    readonly harness: string;
    readonly surface: string | null;
    readonly entrypoint: string | null;
    readonly deploymentProvider: string | null;
    readonly authMode: string | null;
    readonly modelProvider: string | null;
    readonly model: string | null;
    readonly reasoningEffort: string | null;
    readonly reasoningSummary: string | null;
    readonly approvalPolicy: string | null;
    readonly sandboxPolicy: string | null;
    readonly permissionProfile: string | null;
    readonly webSearchMode: string | null;
    readonly mcpServers: string | null;
    readonly appVersion: string | null;
    readonly terminalType: string | null;
    readonly attrs: Record<string, unknown>;
}

const parseAttrs = (attrs: string | null): Record<string, unknown> => {
    if (!attrs) return {};
    try {
        const parsed: unknown = JSON.parse(attrs);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        return {};
    }
};

const str = (value: unknown): string | null =>
    typeof value === "string" && value.length > 0 ? value : null;

export const projectHarnessRunContext = (row: OtelLogEventRow): HarnessRunContextProjection => {
    const attrs = parseAttrs(row.attrs);
    const classified = classifyHarnessSurface({
        harness: row.harness,
        serviceName: str(attrs["service.name"]),
        originator: str(attrs.originator),
        entrypoint: str(attrs.entrypoint),
        deploymentProvider: str(attrs.deployment_provider),
    });
    return {
        sessionId: row.session_id ?? str(attrs["conversation.id"]) ?? str(attrs["session.id"]),
        harness: row.harness,
        surface: classified.surface,
        entrypoint: classified.entrypoint,
        deploymentProvider: classified.deploymentProvider,
        authMode: str(attrs.auth_mode),
        modelProvider: str(attrs.provider_name) ?? str(attrs.model_provider),
        model: row.model ?? str(attrs.model),
        reasoningEffort: str(attrs.reasoning_effort),
        reasoningSummary: str(attrs.reasoning_summary),
        approvalPolicy: str(attrs.approval_policy),
        sandboxPolicy: str(attrs.sandbox_policy),
        permissionProfile: str(attrs.permission_profile) ?? str(attrs["permission.mode"]),
        webSearchMode: str(attrs.web_search_mode),
        mcpServers: str(attrs.mcp_servers),
        appVersion: str(attrs["app.version"]),
        terminalType: str(attrs["terminal.type"]),
        attrs,
    };
};
```

- [ ] **Step 5: Run focused verification**

Run:

```bash
bun test apps/axctl/src/queries/harness-run-context.test.ts apps/axctl/src/queries/insights.test.ts
```

Expected: PASS after Task 2C's `harness-surface.ts` exists. Execute Task 2C before this verification command.

- [ ] **Step 6: Commit**

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/queries/harness-run-context.ts apps/axctl/src/queries/harness-run-context.test.ts
git commit -m "feat(analytics): add harness run context projection"
```

---

## Task 2B: Add Shared Harness Tool Event Projection

**Files:**
- Modify: `packages/schema/src/schema.surql`
- Modify: `apps/axctl/src/queries/insights.ts`
- Create: `apps/axctl/src/queries/harness-tool-events.ts`
- Create: `apps/axctl/src/queries/harness-tool-events.test.ts`

- [ ] **Step 1: Add schema table**

Add this near `harness_run_context` in `packages/schema/src/schema.surql`:

```surql
DEFINE TABLE harness_tool_event SCHEMAFULL;
DEFINE FIELD session         ON harness_tool_event TYPE record<session>;
DEFINE FIELD harness         ON harness_tool_event TYPE string;
DEFINE FIELD event_kind      ON harness_tool_event TYPE string;
DEFINE FIELD tool_name       ON harness_tool_event TYPE option<string>;
DEFINE FIELD tool_call       ON harness_tool_event TYPE option<record<tool_call>>;
DEFINE FIELD provider_event  ON harness_tool_event TYPE option<record<agent_event>>;
DEFINE FIELD otel_event      ON harness_tool_event TYPE option<record<otel_log_event>>;
DEFINE FIELD prompt_id       ON harness_tool_event TYPE option<string>;
DEFINE FIELD tool_use_id     ON harness_tool_event TYPE option<string>;
DEFINE FIELD decision        ON harness_tool_event TYPE option<string>;
DEFINE FIELD decision_source ON harness_tool_event TYPE option<string>;
DEFINE FIELD success         ON harness_tool_event TYPE option<bool>;
DEFINE FIELD error_type      ON harness_tool_event TYPE option<string>;
DEFINE FIELD duration_ms     ON harness_tool_event TYPE option<number>;
DEFINE FIELD attrs           ON harness_tool_event TYPE option<string>;
DEFINE FIELD observed_at     ON harness_tool_event TYPE datetime;
DEFINE INDEX IF NOT EXISTS harness_tool_event_session ON harness_tool_event FIELDS session;
DEFINE INDEX IF NOT EXISTS harness_tool_event_kind ON harness_tool_event FIELDS event_kind;
```

- [ ] **Step 2: Register schema table in insights inventory**

Add this to `SCHEMA_TABLES` in `apps/axctl/src/queries/insights.ts`:

```ts
    { table: "harness_tool_event", stage: "active", note: "Shared tool decision/result projection from transcript, hooks, and OTLP events." },
```

- [ ] **Step 3: Write failing projection tests**

Create `apps/axctl/src/queries/harness-tool-events.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { projectHarnessToolEvent } from "./harness-tool-events.ts";
import type { OtelLogEventRow } from "../otel/rows.ts";

const row = (
    harness: string,
    event_name: string,
    attrs: Record<string, unknown>,
): OtelLogEventRow => ({
    harness,
    event_name,
    session_id: "s1",
    model: null,
    input_tokens: null,
    output_tokens: null,
    reasoning_tokens: null,
    cached_tokens: null,
    tool_tokens: null,
    duration_ms: typeof attrs.duration_ms === "number" ? attrs.duration_ms : null,
    status_code: null,
    attrs: JSON.stringify(attrs),
    observed_at: new Date("2026-06-17T00:00:00Z"),
});

describe("projectHarnessToolEvent", () => {
    test("projects Codex tool decision", () => {
        expect(projectHarnessToolEvent(row("codex", "codex.tool_decision", {
            tool_name: "shell",
            tool_call_id: "call-1",
            decision: "approved",
            source: "policy",
        }))).toMatchObject({
            harness: "codex",
            eventKind: "decision",
            toolName: "shell",
            toolUseId: "call-1",
            decision: "approved",
            decisionSource: "policy",
        });
    });

    test("projects Claude tool result", () => {
        expect(projectHarnessToolEvent(row("claude", "claude_code.tool_result", {
            tool_name: "Bash",
            tool_use_id: "toolu_1",
            success: "false",
            error_type: "permission_denied",
            duration_ms: 45,
        }))).toMatchObject({
            harness: "claude",
            eventKind: "result",
            toolName: "Bash",
            toolUseId: "toolu_1",
            success: false,
            errorType: "permission_denied",
            durationMs: 45,
        });
    });
});
```

- [ ] **Step 4: Create projection helper**

Create `apps/axctl/src/queries/harness-tool-events.ts`:

```ts
import type { OtelLogEventRow } from "../otel/rows.ts";

export interface HarnessToolEventProjection {
    readonly sessionId: string | null;
    readonly harness: string;
    readonly eventKind: "decision" | "result" | "request" | "permission_wait" | "unknown";
    readonly toolName: string | null;
    readonly promptId: string | null;
    readonly toolUseId: string | null;
    readonly decision: string | null;
    readonly decisionSource: string | null;
    readonly success: boolean | null;
    readonly errorType: string | null;
    readonly durationMs: number | null;
    readonly attrs: Record<string, unknown>;
}

const parseAttrs = (attrs: string | null): Record<string, unknown> => {
    if (!attrs) return {};
    try {
        const parsed: unknown = JSON.parse(attrs);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        return {};
    }
};

const str = (value: unknown): string | null =>
    typeof value === "string" && value.length > 0 ? value : null;

const num = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);
    return null;
};

const bool = (value: unknown): boolean | null => {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return null;
};

const eventKind = (eventName: string): HarnessToolEventProjection["eventKind"] => {
    if (eventName.includes("tool_decision")) return "decision";
    if (eventName.includes("tool_result")) return "result";
    if (eventName.includes("api_request")) return "request";
    if (eventName.includes("blocked_on_user") || eventName.includes("permission")) return "permission_wait";
    return "unknown";
};

export const projectHarnessToolEvent = (row: OtelLogEventRow): HarnessToolEventProjection => {
    const attrs = parseAttrs(row.attrs);
    return {
        sessionId: row.session_id,
        harness: row.harness,
        eventKind: eventKind(row.event_name),
        toolName: str(attrs.tool_name) ?? str(attrs.toolName),
        promptId: str(attrs["prompt.id"]),
        toolUseId: str(attrs.tool_use_id) ?? str(attrs.tool_call_id),
        decision: str(attrs.decision),
        decisionSource: str(attrs.source) ?? str(attrs.decision_source),
        success: bool(attrs.success),
        errorType: str(attrs.error_type),
        durationMs: row.duration_ms ?? num(attrs.duration_ms),
        attrs,
    };
};
```

- [ ] **Step 5: Run focused verification**

Run:

```bash
bun test apps/axctl/src/queries/harness-tool-events.test.ts apps/axctl/src/queries/insights.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/queries/harness-tool-events.ts apps/axctl/src/queries/harness-tool-events.test.ts
git commit -m "feat(analytics): add harness tool event projection"
```

---

## Task 2C: Add Shared Surface and Entrypoint Classifier

**Files:**
- Create: `apps/axctl/src/queries/harness-surface.ts`
- Create: `apps/axctl/src/queries/harness-surface.test.ts`

- [ ] **Step 1: Write classifier tests**

Create `apps/axctl/src/queries/harness-surface.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { classifyHarnessSurface } from "./harness-surface.ts";

describe("classifyHarnessSurface", () => {
    test("classifies Codex exec", () => {
        expect(classifyHarnessSurface({ harness: "codex", originator: "codex_exec" })).toEqual({
            surface: "exec",
            entrypoint: "local-noninteractive",
            deploymentProvider: "local",
        });
    });

    test("classifies Codex app server", () => {
        expect(classifyHarnessSurface({ harness: "codex", serviceName: "codex_app_server" })).toEqual({
            surface: "app-server",
            entrypoint: "hosted-task",
            deploymentProvider: "OpenAI hosted",
        });
    });

    test("classifies Claude SDK", () => {
        expect(classifyHarnessSurface({ harness: "claude", entrypoint: "sdk" })).toEqual({
            surface: "sdk",
            entrypoint: "embedded-sdk",
            deploymentProvider: "local",
        });
    });

    test("keeps explicit deployment provider", () => {
        expect(classifyHarnessSurface({ harness: "claude", deploymentProvider: "Bedrock" }).deploymentProvider).toBe("Bedrock");
    });
});
```

- [ ] **Step 2: Implement classifier**

Create `apps/axctl/src/queries/harness-surface.ts`:

```ts
export interface HarnessSurfaceInput {
    readonly harness: string;
    readonly serviceName?: string | null;
    readonly originator?: string | null;
    readonly entrypoint?: string | null;
    readonly deploymentProvider?: string | null;
}

export interface HarnessSurfaceClassification {
    readonly surface: string | null;
    readonly entrypoint: string | null;
    readonly deploymentProvider: string | null;
}

const includes = (value: string | null | undefined, needle: string): boolean =>
    typeof value === "string" && value.toLowerCase().includes(needle);

export const classifyHarnessSurface = (input: HarnessSurfaceInput): HarnessSurfaceClassification => {
    const explicitProvider = input.deploymentProvider ?? null;
    if (input.harness === "codex") {
        if (includes(input.originator, "exec")) {
            return { surface: "exec", entrypoint: "local-noninteractive", deploymentProvider: explicitProvider ?? "local" };
        }
        if (includes(input.serviceName, "app_server")) {
            return { surface: "app-server", entrypoint: "hosted-task", deploymentProvider: explicitProvider ?? "OpenAI hosted" };
        }
        if (includes(input.serviceName, "github")) {
            return { surface: "github-action", entrypoint: "ci", deploymentProvider: explicitProvider ?? "OpenAI hosted" };
        }
        if (includes(input.serviceName, "ide")) {
            return { surface: "ide", entrypoint: "local-interactive", deploymentProvider: explicitProvider ?? "local" };
        }
        return { surface: "cli", entrypoint: "local-interactive", deploymentProvider: explicitProvider ?? "local" };
    }
    if (input.harness === "claude") {
        if (input.entrypoint === "sdk" || includes(input.serviceName, "sdk")) {
            return { surface: "sdk", entrypoint: "embedded-sdk", deploymentProvider: explicitProvider ?? "local" };
        }
        if (includes(input.serviceName, "desktop")) {
            return { surface: "app", entrypoint: "local-interactive", deploymentProvider: explicitProvider ?? "local" };
        }
        if (includes(input.serviceName, "web") || includes(input.serviceName, "cloud")) {
            return { surface: "web/cloud", entrypoint: "hosted-task", deploymentProvider: explicitProvider ?? "Anthropic hosted" };
        }
        return { surface: "cli", entrypoint: "local-interactive", deploymentProvider: explicitProvider ?? "local" };
    }
    return { surface: null, entrypoint: null, deploymentProvider: explicitProvider };
};
```

- [ ] **Step 3: Run focused verification**

Run:

```bash
bun test apps/axctl/src/queries/harness-surface.test.ts apps/axctl/src/queries/harness-run-context.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/axctl/src/queries/harness-surface.ts apps/axctl/src/queries/harness-surface.test.ts
git commit -m "feat(analytics): classify harness surfaces"
```

---

## Task 3: Parse Claude Task Tools Into Plan Snapshots

**Files:**
- Modify: `apps/axctl/src/ingest/plans.ts`
- Modify: `apps/axctl/src/ingest/plans.test.ts`
- Modify: `apps/axctl/src/ingest/transcripts.ts`
- Modify: `apps/axctl/src/ingest/transcripts.test.ts`

- [ ] **Step 1: Add failing plan normalizer tests**

Append to `apps/axctl/src/ingest/plans.test.ts`:

```ts
import { normalizeClaudeTaskCreate, normalizeClaudeTaskUpdate } from "./plans.ts";

describe("Claude Task tool plan normalization", () => {
    test("normalizes TaskCreate input", () => {
        const snapshot = normalizeClaudeTaskCreate({
            sessionId: "s1",
            ts: "2026-06-17T00:00:00Z",
            input: {
                subject: "Write tests",
                description: "Cover Claude task tools",
                activeForm: "Writing tests",
                metadata: { priority: "p1" },
            },
        });
        expect(snapshot).toMatchObject({
            provider: "claude",
            source: "claude_task",
            explanation: "TaskCreate",
            items: [{
                externalId: null,
                seq: 1,
                content: "Write tests",
                activeForm: "Writing tests",
                status: "pending",
            }],
        });
    });

    test("normalizes TaskUpdate input with defensive task id aliases", () => {
        const snapshot = normalizeClaudeTaskUpdate({
            sessionId: "s1",
            ts: "2026-06-17T00:00:00Z",
            input: {
                task_id: "task-1",
                subject: "Write tests",
                status: "in_progress",
                active_form: "Writing tests",
            },
        });
        expect(snapshot.items[0]).toEqual({
            externalId: "task-1",
            seq: 1,
            content: "Write tests",
            activeForm: "Writing tests",
            status: "in_progress",
        });
    });

    test("maps TaskUpdate status deleted to abandoned", () => {
        const snapshot = normalizeClaudeTaskUpdate({
            sessionId: "s1",
            ts: "2026-06-17T00:00:00Z",
            input: { taskId: "task-1", subject: "Remove task", status: "deleted" },
        });
        expect(snapshot.items[0]!.status).toBe("abandoned");
    });
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
bun test apps/axctl/src/ingest/plans.test.ts
```

Expected: FAIL because `normalizeClaudeTaskCreate` and `normalizeClaudeTaskUpdate` are not exported.

- [ ] **Step 3: Add Task tool normalizers**

In `apps/axctl/src/ingest/plans.ts`, add these input types near the existing Claude TodoWrite types:

```ts
type ClaudeTaskCreateInput = {
    readonly subject?: string | null;
    readonly description?: string | null;
    readonly activeForm?: string | null;
    readonly active_form?: string | null;
};

type ClaudeTaskUpdateInput = {
    readonly taskId?: string | null;
    readonly id?: string | null;
    readonly task_id?: string | null;
    readonly status?: string | null;
    readonly subject?: string | null;
    readonly description?: string | null;
    readonly activeForm?: string | null;
    readonly active_form?: string | null;
};

type NormalizeClaudeTaskInput = {
    readonly sessionId: string;
    readonly ts: string;
    readonly input: unknown;
};
```

Add this status helper below `normalizeStatus`:

```ts
function normalizeClaudeTaskStatus(status: string | null | undefined): PlanStatus {
    if (status === "deleted") return "abandoned";
    return normalizeStatus(status);
}
```

Add these payload normalizers below `normalizeClaudeTodoWritePayload`:

```ts
function normalizeClaudeTaskCreatePayload({
    sessionId,
    ts,
    input,
}: NormalizeClaudeTaskInput): NormalizedPlanSnapshot {
    const raw = parseMaybeJsonObject(input) as ClaudeTaskCreateInput;
    const subject = nonEmptyString(typeof raw.subject === "string" ? raw.subject : null);
    const description = nonEmptyString(typeof raw.description === "string" ? raw.description : null);
    const activeForm = nonEmptyString(
        typeof raw.activeForm === "string"
            ? raw.activeForm
            : typeof raw.active_form === "string"
                ? raw.active_form
                : null,
    );
    const content = subject ?? description;
    return {
        provider: "claude",
        sessionId,
        source: "claude_task",
        ts,
        explanation: "TaskCreate",
        items: content ? [{
            externalId: null,
            seq: 1,
            content,
            activeForm,
            status: "pending",
        }] : [],
    };
}

function normalizeClaudeTaskUpdatePayload({
    sessionId,
    ts,
    input,
}: NormalizeClaudeTaskInput): NormalizedPlanSnapshot {
    const raw = parseMaybeJsonObject(input) as ClaudeTaskUpdateInput;
    const taskId = nonEmptyString(
        typeof raw.taskId === "string"
            ? raw.taskId
            : typeof raw.id === "string"
                ? raw.id
                : typeof raw.task_id === "string"
                    ? raw.task_id
                    : null,
    );
    const subject = nonEmptyString(typeof raw.subject === "string" ? raw.subject : null);
    const description = nonEmptyString(typeof raw.description === "string" ? raw.description : null);
    const activeForm = nonEmptyString(
        typeof raw.activeForm === "string"
            ? raw.activeForm
            : typeof raw.active_form === "string"
                ? raw.active_form
                : null,
    );
    const content = subject ?? description ?? taskId;
    return {
        provider: "claude",
        sessionId,
        source: "claude_task",
        ts,
        explanation: "TaskUpdate",
        items: content ? [{
            externalId: taskId,
            seq: 1,
            content,
            activeForm,
            status: normalizeClaudeTaskStatus(typeof raw.status === "string" ? raw.status : null),
        }] : [],
    };
}
```

Add both detectors to `providerPlanDetectors`:

```ts
    {
        provider: "claude",
        source: "claude_task",
        toolName: "TaskCreate",
        normalize: ({ sessionId, ts, input }) =>
            normalizeClaudeTaskCreatePayload({ sessionId, ts, input }),
    },
    {
        provider: "claude",
        source: "claude_task",
        toolName: "TaskUpdate",
        normalize: ({ sessionId, ts, input }) =>
            normalizeClaudeTaskUpdatePayload({ sessionId, ts, input }),
    },
```

Update `providerPlanSignalAvailability.claude`:

```ts
    claude: {
        provider: "claude",
        status: "available",
        planSources: ["claude_todowrite", "claude_task"],
        toolNames: ["TodoWrite", "TaskCreate", "TaskUpdate"],
        evidence: "Claude transcript tool_use blocks expose TodoWrite and Task tool plan signals.",
    },
```

Export these helpers near `normalizeClaudeTodoWrite`:

```ts
export function normalizeClaudeTaskCreate(
    input: NormalizeClaudeTaskInput,
): NormalizedPlanSnapshot {
    const normalized = normalizeProviderPlanSnapshot({
        provider: "claude",
        toolName: "TaskCreate",
        ...input,
    });
    if (normalized === null) {
        throw new Error("missing Claude TaskCreate plan detector");
    }
    return normalized;
}

export function normalizeClaudeTaskUpdate(
    input: NormalizeClaudeTaskInput,
): NormalizedPlanSnapshot {
    const normalized = normalizeProviderPlanSnapshot({
        provider: "claude",
        toolName: "TaskUpdate",
        ...input,
    });
    if (normalized === null) {
        throw new Error("missing Claude TaskUpdate plan detector");
    }
    return normalized;
}
```

- [ ] **Step 4: Route Task tools in transcript extraction**

In `apps/axctl/src/ingest/transcripts.ts`, replace:

```ts
        if (name === "TodoWrite" && input) {
```

with:

```ts
        if ((name === "TodoWrite" || name === "TaskCreate" || name === "TaskUpdate") && input) {
```

- [ ] **Step 5: Run focused verification**

Run:

```bash
bun test apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/ingest/transcripts.parity.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/axctl/src/ingest/plans.ts apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/transcripts.ts apps/axctl/src/ingest/transcripts.test.ts
git commit -m "feat(claude): ingest task tool plan snapshots"
```

---

## Task 4: Add Optional Claude Trace Export and Span Rollups

**Files:**
- Modify: `apps/axctl/src/otel/install-config.ts`
- Modify: `apps/axctl/src/otel/install-config.test.ts`
- Create: `apps/axctl/src/otel/span-rollup.ts`
- Create: `apps/axctl/src/otel/span-rollup.test.ts`

- [ ] **Step 1: Write failing trace opt-in test**

Append to `apps/axctl/src/otel/install-config.test.ts`:

```ts
import { applyClaudeOtelTraceEnv } from "./install-config.ts";

test("adds optional CC trace env without changing default Claude telemetry", () => {
    const next = applyClaudeOtelTraceEnv(applyClaudeOtelEnv({}, ENDPOINT), ENDPOINT);
    expect(next.env.CLAUDE_CODE_ENHANCED_TELEMETRY_BETA).toBe("1");
    expect(next.env.OTEL_TRACES_EXPORTER).toBe("otlp");
    expect(next.env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL).toBe("http/json");
    expect(next.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBe(`${ENDPOINT}/v1/traces`);
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts
```

Expected: FAIL because `applyClaudeOtelTraceEnv` does not exist.

- [ ] **Step 3: Add trace opt-in helper**

Add this to `apps/axctl/src/otel/install-config.ts`:

```ts
export const applyClaudeOtelTraceEnv = (
    settings: ClaudeSettings,
    endpoint: string,
): ClaudeSettings & { env: Record<string, string> } => {
    const base = trimEndpoint(endpoint);
    const env = {
        ...(settings.env ?? {}),
        CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: "1",
        OTEL_TRACES_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${base}/v1/traces`,
    };
    return { ...settings, env };
};
```

- [ ] **Step 4: Write span rollup tests**

Create `apps/axctl/src/otel/span-rollup.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { rollupClaudeSpans } from "./span-rollup.ts";
import type { OtelSpanRow } from "./rows.ts";

const span = (name: string, span_id: string, parent_span_id: string | null, duration_ms: number, attrs: Record<string, unknown>): OtelSpanRow => ({
    harness: "claude",
    name,
    trace_id: "trace-1",
    span_id,
    parent_span_id,
    session_id: "s1",
    started_at: new Date("2026-06-17T00:00:00Z"),
    ended_at: new Date("2026-06-17T00:00:01Z"),
    duration_ms,
    attrs: JSON.stringify(attrs),
    observed_at: new Date("2026-06-17T00:00:00Z"),
});

describe("rollupClaudeSpans", () => {
    test("rolls prompt, model, and tool spans by trace", () => {
        const rows = rollupClaudeSpans([
            span("claude_code.interaction", "root", null, 2000, { "prompt.id": "p1" }),
            span("claude_code.llm_request", "llm", "root", 900, { model: "claude-opus-4-5" }),
            span("claude_code.tool.execution", "tool", "root", 300, { tool_name: "Bash", tool_use_id: "toolu_1" }),
        ]);
        expect(rows).toEqual([{
            traceId: "trace-1",
            sessionId: "s1",
            promptId: "p1",
            interactionMs: 2000,
            modelRequestMs: 900,
            toolExecutionMs: 300,
            permissionWaitMs: 0,
            hookMs: 0,
            subagentMs: 0,
        }]);
    });
});
```

- [ ] **Step 5: Create span rollup helper**

Create `apps/axctl/src/otel/span-rollup.ts`:

```ts
import type { OtelSpanRow } from "./rows.ts";

export interface ClaudeSpanRollup {
    readonly traceId: string;
    readonly sessionId: string | null;
    readonly promptId: string | null;
    readonly interactionMs: number;
    readonly modelRequestMs: number;
    readonly toolExecutionMs: number;
    readonly permissionWaitMs: number;
    readonly hookMs: number;
    readonly subagentMs: number;
}

const parseAttrs = (attrs: string | null): Record<string, unknown> => {
    if (!attrs) return {};
    try {
        const parsed: unknown = JSON.parse(attrs);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        return {};
    }
};

const promptIdOf = (row: OtelSpanRow): string | null => {
    const value = parseAttrs(row.attrs)["prompt.id"];
    return typeof value === "string" && value.length > 0 ? value : null;
};

export const rollupClaudeSpans = (rows: readonly OtelSpanRow[]): ClaudeSpanRollup[] => {
    const byTrace = new Map<string, OtelSpanRow[]>();
    for (const row of rows) {
        if (row.harness !== "claude") continue;
        byTrace.set(row.trace_id, [...(byTrace.get(row.trace_id) ?? []), row]);
    }
    return [...byTrace.entries()].map(([traceId, traceRows]) => ({
        traceId,
        sessionId: traceRows.find((row) => row.session_id !== null)?.session_id ?? null,
        promptId: traceRows.map(promptIdOf).find((value): value is string => value !== null) ?? null,
        interactionMs: traceRows.filter((row) => row.name.includes("interaction")).reduce((sum, row) => sum + row.duration_ms, 0),
        modelRequestMs: traceRows.filter((row) => row.name.includes("llm_request")).reduce((sum, row) => sum + row.duration_ms, 0),
        toolExecutionMs: traceRows.filter((row) => row.name.includes("tool.execution")).reduce((sum, row) => sum + row.duration_ms, 0),
        permissionWaitMs: traceRows.filter((row) => row.name.includes("blocked_on_user")).reduce((sum, row) => sum + row.duration_ms, 0),
        hookMs: traceRows.filter((row) => row.name.includes("hook")).reduce((sum, row) => sum + row.duration_ms, 0),
        subagentMs: traceRows.filter((row) => row.name.includes("subagent")).reduce((sum, row) => sum + row.duration_ms, 0),
    }));
};
```

- [ ] **Step 6: Run focused verification**

Run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/span-rollup.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/axctl/src/otel/install-config.ts apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/span-rollup.ts apps/axctl/src/otel/span-rollup.test.ts
git commit -m "feat(otel): add optional claude trace rollups"
```

---

## Task 5: Add Metadata-Only Claude Sidecar Stage

**Files:**
- Create: `apps/axctl/src/ingest/claude-sidecars.ts`
- Create: `apps/axctl/src/ingest/claude-sidecars.test.ts`
- Modify: `apps/axctl/src/ingest/stage/registry.ts`
- Modify: `packages/schema/src/schema.surql`
- Modify: `apps/axctl/src/queries/insights.ts`

- [ ] **Step 1: Add schema table**

Add this near other Claude/session metadata tables in `packages/schema/src/schema.surql`:

```surql
DEFINE TABLE claude_sidecar_artifact SCHEMAFULL;
DEFINE FIELD session_id    ON claude_sidecar_artifact TYPE option<string>;
DEFINE FIELD project       ON claude_sidecar_artifact TYPE option<string>;
DEFINE FIELD kind          ON claude_sidecar_artifact TYPE string;
DEFINE FIELD path          ON claude_sidecar_artifact TYPE string;
DEFINE FIELD size_bytes    ON claude_sidecar_artifact TYPE number;
DEFINE FIELD content_hash  ON claude_sidecar_artifact TYPE string;
DEFINE FIELD attrs         ON claude_sidecar_artifact TYPE option<string>;
DEFINE FIELD observed_at   ON claude_sidecar_artifact TYPE datetime;
DEFINE INDEX IF NOT EXISTS claude_sidecar_artifact_session ON claude_sidecar_artifact FIELDS session_id;
```

- [ ] **Step 2: Register schema table in insights inventory**

Add this to `SCHEMA_TABLES` in `apps/axctl/src/queries/insights.ts`:

```ts
    { table: "claude_sidecar_artifact", stage: "active", note: "Metadata-only Claude Code sidecar files by session." },
```

- [ ] **Step 3: Write sidecar discovery tests**

Create `apps/axctl/src/ingest/claude-sidecars.test.ts`:

```ts
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { discoverClaudeSidecars } from "./claude-sidecars.ts";

describe("discoverClaudeSidecars", () => {
    test("discovers known session sidecar files with metadata only", async () => {
        const root = await mkdtemp(join(tmpdir(), "ax-claude-sidecars-"));
        const sessionDir = join(root, "projects", "-Users-me-Repo", "session-1");
        await mkdir(join(sessionDir, "tool-results"), { recursive: true });
        await mkdir(join(root, "file-history", "session-1"), { recursive: true });
        await writeFile(join(sessionDir, "tool-results", "toolu_1.txt"), "large output");
        await writeFile(join(root, "file-history", "session-1", "file.txt"), "old content");

        const rows = await discoverClaudeSidecars(join(root, "projects"), root);
        expect(rows.map((row) => row.kind).sort()).toEqual(["file-history", "tool-results"]);
        expect(rows.every((row) => row.contentExcerpt === null)).toBe(true);
        expect(rows.every((row) => row.contentHash.length === 16)).toBe(true);
    });
});
```

- [ ] **Step 4: Implement discovery helper and stage skeleton**

Create `apps/axctl/src/ingest/claude-sidecars.ts`:

```ts
import { createHash } from "node:crypto";
import { readdir, stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { BaseStageStats, IngestContext, StageMeta } from "./stage/types.ts";
import type { StageDef } from "./stage/registry.ts";

export interface ClaudeSidecarRow {
    readonly sessionId: string | null;
    readonly project: string | null;
    readonly kind: string;
    readonly path: string;
    readonly sizeBytes: number;
    readonly contentHash: string;
    readonly contentExcerpt: string | null;
    readonly attrs: Record<string, string>;
}

const hash = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

const listFiles = async (dir: string): Promise<string[]> => {
    try {
        const entries = await readdir(dir, { withFileTypes: true });
        const nested = await Promise.all(entries.map(async (entry) => {
            const path = join(dir, entry.name);
            return entry.isDirectory() ? listFiles(path) : [path];
        }));
        return nested.flat();
    } catch {
        return [];
    }
};

const sidecarKind = (path: string): string | null => {
    if (path.includes("/tool-results/")) return "tool-results";
    if (path.includes("/file-history/")) return "file-history";
    if (path.includes("/plans/")) return "plans";
    if (path.includes("/tasks/")) return "tasks";
    if (path.includes("/session-env/")) return "session-env";
    if (path.includes("/debug/")) return "debug";
    return null;
};

const sessionIdFromPath = (path: string): string | null => {
    const projectMatch = path.match(/\/projects\/[^/]+\/([^/]+)\//);
    if (projectMatch?.[1]) return projectMatch[1];
    const historyMatch = path.match(/\/file-history\/([^/]+)\//);
    return historyMatch?.[1] ?? null;
};

const projectFromPath = (path: string): string | null => {
    const match = path.match(/\/projects\/([^/]+)\//);
    return match?.[1] ?? null;
};

export const discoverClaudeSidecars = async (
    transcriptsDir: string,
    claudeRoot: string,
): Promise<ClaudeSidecarRow[]> => {
    const files = [
        ...await listFiles(transcriptsDir),
        ...await listFiles(join(claudeRoot, "file-history")),
        ...await listFiles(join(claudeRoot, "plans")),
        ...await listFiles(join(claudeRoot, "tasks")),
        ...await listFiles(join(claudeRoot, "session-env")),
        ...await listFiles(join(claudeRoot, "debug")),
    ];
    const rows: ClaudeSidecarRow[] = [];
    for (const path of files) {
        const kind = sidecarKind(path);
        if (!kind) continue;
        const info = await stat(path).catch(() => null);
        if (!info?.isFile()) continue;
        const bytes = await readFile(path).catch(() => null);
        if (bytes === null) continue;
        rows.push({
            sessionId: sessionIdFromPath(path),
            project: projectFromPath(path),
            kind,
            path,
            sizeBytes: Number(info.size),
            contentHash: hash(bytes),
            contentExcerpt: null,
            attrs: {},
        });
    }
    return rows;
};

export interface ClaudeSidecarStats extends BaseStageStats {
    readonly artifacts: number;
}

export const claudeSidecarsStage: StageDef<ClaudeSidecarStats, never> = {
    meta: StageMeta.make({ key: "claude-sidecars", deps: ["claude", "subagents"], tags: ["ingest"] }),
    run: (_ctx: IngestContext) => ({
        files: 0,
        artifacts: 0,
    }),
};
```

- [ ] **Step 5: Register the stage**

Modify `apps/axctl/src/ingest/stage/registry.ts`:

```ts
import { claudeSidecarsStage } from "../claude-sidecars.ts";
```

Place `claudeSidecarsStage` after `subagentsStage` in `ALL_STAGES`.

- [ ] **Step 6: Run focused verification**

Run:

```bash
bun test apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/stage/registry.test.ts apps/axctl/src/queries/insights.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/ingest/claude-sidecars.ts apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/stage/registry.ts
git commit -m "feat(claude): discover sidecar metadata"
```

---

## Task 6: Add Typed Claude Config Inventory

**Files:**
- Create: `apps/axctl/src/ingest/claude-config.ts`
- Create: `apps/axctl/src/ingest/claude-config.test.ts`
- Modify: `apps/axctl/src/ingest/stage/registry.ts`
- Modify: `packages/schema/src/schema.surql`
- Modify: `apps/axctl/src/queries/insights.ts`

- [ ] **Step 1: Add config schema table**

Add this to `packages/schema/src/schema.surql`:

```surql
DEFINE TABLE claude_config_artifact SCHEMAFULL;
DEFINE FIELD scope         ON claude_config_artifact TYPE string;
DEFINE FIELD kind          ON claude_config_artifact TYPE string;
DEFINE FIELD path          ON claude_config_artifact TYPE string;
DEFINE FIELD content_hash  ON claude_config_artifact TYPE string;
DEFINE FIELD parse_status  ON claude_config_artifact TYPE string;
DEFINE FIELD attrs         ON claude_config_artifact TYPE option<string>;
DEFINE FIELD observed_at   ON claude_config_artifact TYPE datetime;
DEFINE INDEX IF NOT EXISTS claude_config_artifact_kind ON claude_config_artifact FIELDS kind;
```

- [ ] **Step 2: Write parser tests**

Create `apps/axctl/src/ingest/claude-config.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { parseClaudeSettingsArtifact } from "./claude-config.ts";

describe("parseClaudeSettingsArtifact", () => {
    test("extracts safe settings metadata", () => {
        const artifact = parseClaudeSettingsArtifact({
            scope: "project",
            path: "/repo/.claude/settings.json",
            text: JSON.stringify({
                model: "opusplan",
                outputStyle: "engineering",
                permissions: {
                    allow: ["Bash(git status:*)"],
                    ask: ["Bash(rm:*)"],
                    deny: ["WebFetch(*)"],
                },
                hooks: {
                    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "bun test" }] }],
                },
                env: {
                    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
                    SECRET_TOKEN: "do-not-store",
                },
            }),
        });
        expect(artifact.parseStatus).toBe("ok");
        expect(artifact.attrs).toEqual({
            model: "opusplan",
            outputStyle: "engineering",
            permissionAllowCount: 1,
            permissionAskCount: 1,
            permissionDenyCount: 1,
            hookEventCount: 1,
            envKeys: ["CLAUDE_CODE_ENABLE_TELEMETRY", "SECRET_TOKEN"],
        });
    });

    test("marks invalid JSON without throwing", () => {
        const artifact = parseClaudeSettingsArtifact({
            scope: "user",
            path: "/home/me/.claude/settings.json",
            text: "{",
        });
        expect(artifact.parseStatus).toBe("invalid_json");
        expect(artifact.attrs).toEqual({});
    });
});
```

- [ ] **Step 3: Implement parser helper**

Create `apps/axctl/src/ingest/claude-config.ts`:

```ts
import { createHash } from "node:crypto";
import { BaseStageStats, IngestContext, StageMeta } from "./stage/types.ts";
import type { StageDef } from "./stage/registry.ts";

export interface ClaudeConfigArtifact {
    readonly scope: string;
    readonly kind: string;
    readonly path: string;
    readonly contentHash: string;
    readonly parseStatus: string;
    readonly attrs: Record<string, unknown>;
}

const hashText = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

const asRecord = (input: unknown): Record<string, unknown> =>
    typeof input === "object" && input !== null && !Array.isArray(input)
        ? input as Record<string, unknown>
        : {};

const countList = (input: unknown): number => Array.isArray(input) ? input.length : 0;

export const parseClaudeSettingsArtifact = (input: {
    readonly scope: string;
    readonly path: string;
    readonly text: string;
}): ClaudeConfigArtifact => {
    let parsed: Record<string, unknown>;
    try {
        parsed = asRecord(JSON.parse(input.text));
    } catch {
        return {
            scope: input.scope,
            kind: "settings",
            path: input.path,
            contentHash: hashText(input.text),
            parseStatus: "invalid_json",
            attrs: {},
        };
    }
    const permissions = asRecord(parsed.permissions);
    const hooks = asRecord(parsed.hooks);
    const env = asRecord(parsed.env);
    return {
        scope: input.scope,
        kind: "settings",
        path: input.path,
        contentHash: hashText(input.text),
        parseStatus: "ok",
        attrs: {
            model: typeof parsed.model === "string" ? parsed.model : null,
            outputStyle: typeof parsed.outputStyle === "string" ? parsed.outputStyle : null,
            permissionAllowCount: countList(permissions.allow),
            permissionAskCount: countList(permissions.ask),
            permissionDenyCount: countList(permissions.deny),
            hookEventCount: Object.keys(hooks).length,
            envKeys: Object.keys(env).sort(),
        },
    };
};

export interface ClaudeConfigStats extends BaseStageStats {
    readonly artifacts: number;
}

export const claudeConfigStage: StageDef<ClaudeConfigStats, never> = {
    meta: StageMeta.make({ key: "claude-config", deps: ["skills", "commands", "agent-def"], tags: ["ingest"] }),
    run: (_ctx: IngestContext) => ({
        files: 0,
        artifacts: 0,
    }),
};
```

- [ ] **Step 4: Register schema table in insights inventory**

Add to `SCHEMA_TABLES` in `apps/axctl/src/queries/insights.ts`:

```ts
    { table: "claude_config_artifact", stage: "active", note: "Typed metadata from Claude Code settings and instruction artifacts." },
```

- [ ] **Step 5: Register stage**

Modify `apps/axctl/src/ingest/stage/registry.ts`:

```ts
import { claudeConfigStage } from "../claude-config.ts";
```

Place `claudeConfigStage` after `agentDefStage` in `ALL_STAGES`.

- [ ] **Step 6: Run focused verification**

Run:

```bash
bun test apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/ingest/stage/registry.test.ts apps/axctl/src/queries/insights.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/ingest/claude-config.ts apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/ingest/stage/registry.ts
git commit -m "feat(claude): inventory config metadata"
```

---

## Task 7: Add SDK Entrypoint Labels and SessionStore Key Helpers

**Files:**
- Modify: `apps/axctl/src/ingest/provider-events.ts`
- Create: `apps/axctl/src/sdk/session-store.ts`
- Create: `apps/axctl/src/sdk/session-store.test.ts`

- [ ] **Step 1: Write SessionStore key tests**

Create `apps/axctl/src/sdk/session-store.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { axSessionStoreKey, parseAxSessionStoreKey } from "./session-store.ts";

describe("axSessionStoreKey", () => {
    test("round trips project, session, and optional subpath", () => {
        const key = axSessionStoreKey({
            projectKey: "-Users-me-Repo",
            sessionId: "session-1",
            subpath: "subagents/agent-1.jsonl",
        });
        expect(parseAxSessionStoreKey(key)).toEqual({
            projectKey: "-Users-me-Repo",
            sessionId: "session-1",
            subpath: "subagents/agent-1.jsonl",
        });
    });
});
```

- [ ] **Step 2: Implement SessionStore key helper**

Create `apps/axctl/src/sdk/session-store.ts`:

```ts
export interface AxSessionStoreKey {
    readonly projectKey: string;
    readonly sessionId: string;
    readonly subpath?: string;
}

export interface AxSessionStoreAppendPayload {
    readonly key: AxSessionStoreKey;
    readonly entries: readonly unknown[];
    readonly entrypoint: "sdk";
    readonly sdkLanguage: "typescript" | "python" | "unknown";
    readonly observedAt: string;
}

export const axSessionStoreKey = (key: AxSessionStoreKey): string =>
    JSON.stringify({
        projectKey: key.projectKey,
        sessionId: key.sessionId,
        subpath: key.subpath ?? null,
    });

export const parseAxSessionStoreKey = (value: string): AxSessionStoreKey => {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("invalid ax session store key");
    }
    const record = parsed as Record<string, unknown>;
    if (typeof record.projectKey !== "string" || typeof record.sessionId !== "string") {
        throw new Error("invalid ax session store key");
    }
    return {
        projectKey: record.projectKey,
        sessionId: record.sessionId,
        ...(typeof record.subpath === "string" ? { subpath: record.subpath } : {}),
    };
};
```

- [ ] **Step 3: Document provider label convention in code**

In `apps/axctl/src/ingest/provider-events.ts`, add this comment above `AgentProviderName`:

```ts
// Claude Agent SDK sessions still run through the Claude Code CLI and should use
// provider "claude" with labels.entrypoint = "sdk" unless a future parser needs
// a separate provider. This keeps cross-Claude analytics unified while allowing
// SDK-hosted sessions to be filtered by entrypoint.
```

- [ ] **Step 4: Run focused verification**

Run:

```bash
bun test apps/axctl/src/sdk/session-store.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/axctl/src/ingest/provider-events.ts apps/axctl/src/sdk/session-store.ts apps/axctl/src/sdk/session-store.test.ts
git commit -m "feat(sdk): add claude session store keys"
```

---

## Task 8: Add Shared Harness Docs Drift Check

**Files:**
- Create: `scripts/check-harness-docs-drift.ts`
- Create: `scripts/check-harness-docs-drift.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write parser tests**

Create `scripts/check-harness-docs-drift.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { parseClaudeDocsIndex, parseCodexDocsIndex, missingWatchedSlugs } from "./check-harness-docs-drift.ts";

describe("parseClaudeDocsIndex", () => {
    test("extracts direct markdown docs links", () => {
        const rows = parseClaudeDocsIndex(`
- [Monitoring](https://code.claude.com/docs/en/monitoring-usage.md): Learn how to enable OpenTelemetry.
- [Todo Lists](https://code.claude.com/docs/en/agent-sdk/todo-tracking.md): Task tools.
`);
        expect(rows).toEqual([
            { slug: "monitoring-usage", title: "Monitoring" },
            { slug: "agent-sdk/todo-tracking", title: "Todo Lists" },
        ]);
    });
});

describe("parseCodexDocsIndex", () => {
    test("extracts Source sections from the Codex manual", () => {
        const rows = parseCodexDocsIndex(`
Source: https://developers.openai.com/codex/config-advanced.md
# Advanced Configuration

Source: https://developers.openai.com/codex/hooks.md
# Hooks
`);
        expect(rows).toEqual([
            { slug: "config-advanced", title: "config-advanced" },
            { slug: "hooks", title: "hooks" },
        ]);
    });
});

describe("missingWatchedSlugs", () => {
    test("reports watched slugs absent from an index", () => {
        expect(missingWatchedSlugs([{ slug: "monitoring-usage", title: "Monitoring" }], ["monitoring-usage", "settings"])).toEqual(["settings"]);
    });
});
```

- [ ] **Step 2: Create drift script**

Create `scripts/check-harness-docs-drift.ts`:

```ts
export interface DocsEntry {
    readonly slug: string;
    readonly title: string;
}

export const parseClaudeDocsIndex = (text: string): DocsEntry[] => {
    const out: DocsEntry[] = [];
    const re = /^- \[([^\]]+)\]\(https:\/\/code\.claude\.com\/docs\/en\/(.+?)\.md\):/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
        out.push({ title: match[1]!, slug: match[2]! });
    }
    return out;
};

export const parseCodexDocsIndex = (text: string): DocsEntry[] => {
    const out: DocsEntry[] = [];
    const re = /^Source: https:\/\/developers\.openai\.com\/codex\/(.+?)\.md$/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
        const slug = match[1]!;
        out.push({ slug, title: slug.split("/").at(-1) ?? slug });
    }
    return out;
};

export const missingWatchedSlugs = (
    entries: readonly DocsEntry[],
    watched: readonly string[],
): string[] => watched.filter((slug) => !entries.some((entry) => entry.slug === slug));

const claudeWatched = [
    "monitoring-usage",
    "claude-directory",
    "sessions",
    "settings",
    "env-vars",
    "hooks",
    "permissions",
    "mcp",
    "plugins",
    "skills",
    "sub-agents",
    "agent-sdk/observability",
    "agent-sdk/session-storage",
    "agent-sdk/todo-tracking",
    "agent-sdk/file-checkpointing",
    "agent-sdk/user-input",
];

const codexWatched = [
    "config-advanced",
    "agent-approvals-security",
    "concepts/sandboxing",
    "permissions",
    "hooks",
    "mcp",
    "skills",
    "rules",
    "plugins",
    "concepts/subagents",
    "subagents",
    "app-server",
    "sdk",
    "github-action",
    "cloud",
];

const fetchText = async (url: string): Promise<string> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`docs fetch failed for ${url}: ${res.status} ${res.statusText}`);
    return res.text();
};

if (import.meta.main) {
    const [claudeText, codexText] = await Promise.all([
        fetchText("https://code.claude.com/docs/llms.txt"),
        fetchText("https://developers.openai.com/codex/llms-full.txt"),
    ]);
    const claudeEntries = parseClaudeDocsIndex(claudeText);
    const codexEntries = parseCodexDocsIndex(codexText);
    const claudeMissing = missingWatchedSlugs(claudeEntries, claudeWatched);
    const codexMissing = missingWatchedSlugs(codexEntries, codexWatched);
    console.log(JSON.stringify({
        claude: {
            total: claudeEntries.length,
            watched: claudeWatched.length,
            missingWatched: claudeMissing,
        },
        codex: {
            total: codexEntries.length,
            watched: codexWatched.length,
            missingWatched: codexMissing,
        },
    }, null, 2));
    if (claudeEntries.length === 0 || codexEntries.length === 0 || claudeMissing.length > 0 || codexMissing.length > 0) {
        process.exit(1);
    }
}
```

- [ ] **Step 3: Add package script**

Add this to the root `package.json` scripts object:

```json
"check:harness-docs": "bun scripts/check-harness-docs-drift.ts"
```

- [ ] **Step 4: Run focused verification**

Run:

```bash
bun test scripts/check-harness-docs-drift.test.ts
bun run check:harness-docs
```

Expected: both commands PASS. The script prints a JSON object with nonzero `claude.total`, nonzero `codex.total`, and empty `missingWatched` arrays for both providers.

- [ ] **Step 5: Commit**

```bash
git add package.json scripts/check-harness-docs-drift.ts scripts/check-harness-docs-drift.test.ts
git commit -m "chore: watch harness docs drift"
```

---

## Whole-Plan Verification

Run after all tasks land:

```bash
bun test apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.test.ts apps/axctl/src/queries/harness-run-context.test.ts apps/axctl/src/queries/harness-tool-events.test.ts apps/axctl/src/queries/harness-surface.test.ts apps/axctl/src/otel/span-rollup.test.ts apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/sdk/session-store.test.ts scripts/check-harness-docs-drift.test.ts
bun run typecheck
bun run check:harness-docs
```

Expected:

- All listed tests pass.
- Typecheck completes without new errors.
- `check:harness-docs` prints empty `missingWatched` arrays for Claude and Codex.

## Self-Review

- Spec coverage: the plan covers the Claude report's P0 logs, P0/P1 traces, P1 sidecars, P1 typed config, P1 SDK entrypoint, P1 Task tools, P2 surface labels, and P2 docs drift. It also covers the shared roadmap's `harness_run_context`, `harness_tool_event`, shared surface normalization, provider-neutral config/artifact direction, task/subagent lifecycle direction, and docs drift loop.
- Placeholder scan: no step relies on an unspecified file or unnamed test command.
- Type consistency: plan/source names are `claude_todowrite`, `claude_task`, `codex_update_plan`; shared surfaces use `surface`, `entrypoint`, and `deploymentProvider`; Claude SDK entrypoint stays provider `claude` with `labels.entrypoint = "sdk"`.
