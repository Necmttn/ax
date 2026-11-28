# Shared harness analytics roadmap

Date: 2026-06-17

Inputs:

- Claude Code docs review:
  `.claude/worktrees/claude-code-docs-analytics/docs/superpowers/reports/2026-06-17-claude-code-docs-harness-analytics.md`
- Codex docs audit:
  `docs/research/2026-06-17-codex-docs-analytics-audit.md`

## Synthesis

Both reviews reached the same architectural conclusion: ax's transcript ingest
is already strong. The next quality jump comes from projecting provider-specific
runtime evidence into shared harness facts.

The common missing layer is:

- typed run context: surface, entrypoint, auth/provider, model/effort,
  sandbox/approval/permission, MCP/tooling, app/CLI version
- typed tool lifecycle events: approval/denial, decision source, result
  success/failure, duration, prompt/session correlation
- typed guidance/config provenance: which agent instructions, skills, rules,
  hooks, MCP servers, memories, profiles, and managed policies shaped the run
- typed sidecar/artifact evidence: task state, checkpoint/file-history,
  spilled outputs, browser/computer-use artifacts, appshots/sites, hosted task
  metadata
- docs drift watch: provider docs now change fast enough that parser
  assumptions need an explicit freshness loop

The roadmap below keeps provider-specific ingest at the edges, then normalizes
into shared tables/queries so Claude and Codex can be compared directly.

## Current baseline

Already in place:

- `session`, `agent_session`, `agent_event`, `turn`, `tool_call`,
  `session_token_usage`, `turn_token_usage`, `compaction`, and guidance
  revision tables.
- Claude transcript ingest, Claude subagent ingest, Claude tool/TodoWrite/skill
  extraction, file evidence, thinking/token/cost signals.
- Codex transcript ingest, Codex provider events, plan snapshots, token counts,
  reasoning output tokens, compactions, and synthetic `codex:<tool>` skills.
- OTLP metrics/traces/logs tables plus `telemetry_of` correlation.
- In this branch: Codex OTLP now preserves `codex.tool_decision` and
  `codex.tool_result` logs.

Main gap:

- `otel_log_event.attrs` already contains many useful facts, but most analytics
  still have to parse raw JSON or ignore it. Claude log export is also not
  enabled by `ax install` yet.

## Roadmap

### P0. Enable Claude logs and keep Codex tool events

Status:

- Codex: done in this branch for `codex.tool_decision` and
  `codex.tool_result`.
- Claude: next immediate slice.

Work:

1. Update `applyClaudeOtelEnv` to set:
   - `OTEL_LOGS_EXPORTER=otlp`
   - `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL=http/json`
   - `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=<endpoint>/v1/logs`
2. Keep sensitive Claude detail flags off by default.
3. Expand `LOG_ALLOWLIST.claude` for documented event families:
   `tool_result`, `api_request`, `api_refusal`, permission mode changes, MCP
   server connection, plugin installed/loaded, hook registered/execution,
   compaction, auth, internal error, retries exhausted, feedback.
4. Add fixtures proving event attrs survive and token/duration/status columns
   still lift correctly.

Why first:

- This gives both major harnesses comparable OTLP event coverage without a new
  schema.
- It unblocks the next two shared projections.

Deliverable issue:

- `claude-otel-logs-parity`

### P0. Shared `harness_run_context`

Goal:

Create a typed session-level context projection from transcript metadata plus
OTLP startup/conversation events.

Candidate table:

```surql
DEFINE TABLE harness_run_context SCHEMAFULL;
DEFINE FIELD session              ON harness_run_context TYPE record<session>;
DEFINE FIELD harness              ON harness_run_context TYPE string;
DEFINE FIELD surface              ON harness_run_context TYPE option<string>;
DEFINE FIELD entrypoint           ON harness_run_context TYPE option<string>;
DEFINE FIELD deployment_provider  ON harness_run_context TYPE option<string>;
DEFINE FIELD auth_mode            ON harness_run_context TYPE option<string>;
DEFINE FIELD model_provider       ON harness_run_context TYPE option<string>;
DEFINE FIELD model                ON harness_run_context TYPE option<string>;
DEFINE FIELD reasoning_effort     ON harness_run_context TYPE option<string>;
DEFINE FIELD reasoning_summary    ON harness_run_context TYPE option<string>;
DEFINE FIELD approval_policy      ON harness_run_context TYPE option<string>;
DEFINE FIELD sandbox_policy       ON harness_run_context TYPE option<string>;
DEFINE FIELD permission_profile   ON harness_run_context TYPE option<string>;
DEFINE FIELD web_search_mode      ON harness_run_context TYPE option<string>;
DEFINE FIELD mcp_servers          ON harness_run_context TYPE option<string>;
DEFINE FIELD app_version          ON harness_run_context TYPE option<string>;
DEFINE FIELD terminal_type        ON harness_run_context TYPE option<string>;
DEFINE FIELD source_event         ON harness_run_context TYPE option<record<otel_log_event>>;
DEFINE FIELD attrs                ON harness_run_context TYPE option<string>;
DEFINE FIELD observed_at          ON harness_run_context TYPE datetime;
```

Initial sources:

- Codex: `codex.conversation_starts` attrs already include
  `reasoning_effort`, `reasoning_summary`, `approval_policy`,
  `sandbox_policy`, `mcp_servers`, `auth_mode`, `originator`,
  `terminal.type`, `app.version`, `model`.
- Claude: once logs are enabled, startup/prompt events and metrics resource
  attrs can provide prompt/session correlation, model, effort, permission mode,
  and harness version where present.
- Transcript fallback: `session.model`, `session.reasoning_effort`,
  `session.source`, `agent_provider.version`, cwd/repo.

Queries unlocked:

- quality/cost by sandbox or permission mode
- model/effort comparisons with real auth/provider context
- MCP-enabled vs no-MCP comparisons
- CLI/exec/IDE/app/cloud behavior split

Deliverable issue:

- `harness-run-context-facts`

### P0/P1. Shared `harness_tool_event`

Goal:

Normalize tool approval/result/latency events across Claude and Codex.

Candidate table:

```surql
DEFINE TABLE harness_tool_event SCHEMAFULL;
DEFINE FIELD session          ON harness_tool_event TYPE record<session>;
DEFINE FIELD harness          ON harness_tool_event TYPE string;
DEFINE FIELD event_kind       ON harness_tool_event TYPE string; -- decision|result|request|permission_wait
DEFINE FIELD tool_name        ON harness_tool_event TYPE option<string>;
DEFINE FIELD tool_call        ON harness_tool_event TYPE option<record<tool_call>>;
DEFINE FIELD provider_event   ON harness_tool_event TYPE option<record<agent_event>>;
DEFINE FIELD otel_event       ON harness_tool_event TYPE option<record<otel_log_event>>;
DEFINE FIELD prompt_id        ON harness_tool_event TYPE option<string>;
DEFINE FIELD tool_use_id      ON harness_tool_event TYPE option<string>;
DEFINE FIELD decision         ON harness_tool_event TYPE option<string>;
DEFINE FIELD decision_source  ON harness_tool_event TYPE option<string>;
DEFINE FIELD success          ON harness_tool_event TYPE option<bool>;
DEFINE FIELD error_type       ON harness_tool_event TYPE option<string>;
DEFINE FIELD duration_ms      ON harness_tool_event TYPE option<number>;
DEFINE FIELD attrs            ON harness_tool_event TYPE option<string>;
DEFINE FIELD observed_at      ON harness_tool_event TYPE datetime;
```

Initial sources:

- Codex: `codex.tool_decision`, `codex.tool_result`, transcript tool calls.
- Claude: `claude_code.tool_decision`, `claude_code.tool_result`,
  `permission_mode_changed`, transcript tool calls, hook invocation rows.

Queries unlocked:

- denied tool attempts by tool, provider, surface, sandbox
- config-vs-user approval source
- tool result success/failure and latency by harness
- approval wait cost/churn episodes
- hooks and permissions correlated with tool failures

Deliverable issue:

- `harness-tool-events`

### P1. Surface and entrypoint normalization

Goal:

Stop comparing all provider sessions as plain `claude` or `codex`.

Shared dimensions:

- `surface`: cli, exec, ide, app, web/cloud, app-server, sdk, github-action,
  slack, linear, remote-host, browser/computer-use, unknown
- `entrypoint`: local-interactive, local-noninteractive, hosted-task,
  embedded-sdk, automation, ci, connector
- `deployment_provider`: local, OpenAI hosted, Anthropic hosted, Bedrock,
  Vertex, Azure/OpenAI proxy, custom gateway, unknown

Provider evidence:

- Codex: `originator`, OTLP resource `service.name`, app-server/SDK/GitHub
  Action docs, cloud/app docs, auth/provider attrs.
- Claude: Agent SDK docs, CLI/Desktop/IDE/cloud/CI docs, OTel resource attrs,
  session store adapter labels, environment/provider settings.

Implementation:

1. Add a pure classifier with fixtures for known attrs.
2. Store the result on `harness_run_context`.
3. Teach cost/churn/dispatch/skills queries to optionally group by surface.

Deliverable issue:

- `harness-surface-normalization`

### P1. Typed guidance and config graph

Goal:

Explain behavior differences that look like "model quality" but actually came
from config, instructions, hooks, rules, MCP, skills, or managed policy.

Use existing foundation:

- `guidance_source`
- `guidance_revision`

Extend with typed facts rather than storing raw sensitive bodies:

- `guidance_artifact_kind`: AGENTS/CLAUDE.md, settings/config, rule, hook,
  MCP server, skill, subagent/agent definition, memory, workflow/custom prompt,
  output style, plugin
- scope: managed/system, user, project, local, plugin, marketplace
- safe metadata: content hash, byte/token size, parse status, command hash,
  event names, matcher counts, MCP server names or hashes, enabled tool counts,
  model/effort overrides, permission rule counts

Provider-specific first slices:

- Claude: parse `.claude` settings, hooks, MCP, output styles, rules, skills,
  agents/subagents, workflows, memory files.
- Codex: parse `~/.codex/config.toml`, project `.codex/config.toml`, hooks,
  rules, skills, plugins, MCP servers, custom prompts, memories, permission
  profiles, managed requirements where available.

Queries unlocked:

- which guidance revision was active for a session
- whether a hook/rule/policy correlates with blocked tools or failures
- whether prompt/context bloat comes from memory, rules, skills, or AGENTS files
- which teams/repos have stale or high-risk automation config

Deliverable issue:

- `harness-guidance-config-graph`

### P1/P2. Sidecar and artifact evidence

Goal:

Capture important non-transcript state as metadata-first evidence.

Claude first slice:

- `tool-results`
- `file-history`
- `plans`
- `tasks`
- `session-env`
- `shell-snapshots`
- `stats-cache.json`
- `debug` metadata

Codex first slice:

- app-server/programmatic thread event metadata where locally available
- browser/computer-use/appshot/site artifacts when exposed by logs or APIs
- hosted task metadata through app-server/compliance/analytics paths where
  authorized

Privacy rule:

- Default to hashes, sizes, timestamps, kind, relation ids, and bounded excerpts.
- Do not ingest raw paste/image/cache/API bodies by default.

Deliverable issues:

- `claude-sidecar-metadata`
- `codex-artifact-event-metadata`

### P1/P2. Task, plan, and subagent lifecycle normalization

Goal:

Represent provider task systems consistently.

Claude evidence:

- subagent transcript folders already ingest
- docs say Agent SDK / current task tracking uses structured Task tools
  alongside or instead of TodoWrite

Codex evidence:

- docs expose subagent roles, model/effort tuning, and SubagentStart/Stop hook
  events

Work:

1. Extend plan snapshots to cover Claude `TaskCreate`, `TaskUpdate`,
   `TaskGet`, `TaskList`.
2. Capture Codex subagent start/stop/type/model/effort when present in hooks,
   transcripts, or OTLP.
3. Normalize parent/child linkage and dispatch economics across harnesses.

Deliverable issue:

- `harness-task-subagent-lifecycle`

### P2. Hosted and SDK ingestion paths

Goal:

Stop assuming every useful session is recoverable from local transcript folders.

Claude:

- Agent SDK SessionStore adapter or `ax serve` append endpoint.
- Entry labels: `entrypoint=sdk`, language, host app, deployment provider.

Codex:

- App Server thread/event ingestion prototype.
- Enterprise Compliance/Analytics API investigation for hosted tasks, GitHub
  review, Slack, Linear, and cloud/web tasks.

Deliverable issues:

- `claude-agent-sdk-session-store`
- `codex-hosted-task-ingest-spike`

### P2. Docs drift watch

Goal:

Keep parser assumptions from silently aging out.

Work:

1. Track hashes for provider docs indexes and high-risk pages:
   telemetry/monitoring, transcript/session storage, config/settings,
   sidecars, tasks/plans, hooks, MCP, permissions/sandbox, subagents, SDK,
   hosted/cloud.
2. Emit a brief when those docs change:
   - likely parser impact
   - likely config/install impact
   - likely privacy impact
3. Optionally create `.ax/tasks/docs-drift-<date>.md` for review.

Deliverable issue:

- `harness-docs-drift-watch`

## Suggested implementation order

1. `claude-otel-logs-parity`
   - smallest high-signal fix
   - makes Claude/Codex event coverage symmetric enough for shared queries
2. `harness-run-context-facts`
   - builds the shared comparison axis every later query needs
   - mostly projection over already-stored attrs plus transcript fallback
3. `harness-tool-events`
   - uses the Codex fix in this branch and the Claude log parity slice
   - immediately improves approval, failure, and latency analytics
4. `harness-surface-normalization`
   - prevents misleading aggregate comparisons
   - useful before larger dashboard/report work
5. `harness-guidance-config-graph`
   - bigger, but explains many otherwise mysterious behavior differences
6. `claude-sidecar-metadata`
   - provider-specific but high value because Claude docs enumerate local
     sidecars clearly
7. `harness-task-subagent-lifecycle`
   - pulls Claude Task tools and Codex subagents into one planning/delegation
     model
8. `codex-hosted-task-ingest-spike` and `claude-agent-sdk-session-store`
   - broader surface coverage once local runtime facts are typed
9. `harness-docs-drift-watch`
   - small operational loop; can happen anytime, but best after the schemas
     above define what "harness-affecting docs" means

## What to avoid

- Do not enable raw prompt/tool/API body telemetry by default.
- Do not create separate Claude-only and Codex-only analytics surfaces when a
  shared projection can represent both.
- Do not add per-row Surreal deref chains for telemetry enrichment; keep the
  existing batched rollup discipline.
- Do not treat hosted APIs as a prerequisite for local analytics improvement.
  Local OTel/config projections produce value first.
