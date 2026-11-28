# Claude Code docs review for ax harness analytics

Date: 2026-06-17

Objective: review every current Claude Code docs page and identify additions that would improve ax's analytics over the Claude harness.

## Method

- Source of truth: the official Claude Code docs index at <https://code.claude.com/docs/llms.txt>.
- Inventory count from that index: 148 pages total: 105 core docs, 30 Agent SDK docs, 13 "What's new" pages.
- High-signal pages were opened directly, with special focus on Monitoring, `.claude` directory, sessions, settings, Agent SDK observability, session storage, todo tracking, file checkpointing, and user-input handling.
- Current ax implementation was checked against the docs in:
  - `apps/axctl/src/otel/install-config.ts`
  - `apps/axctl/src/otel/normalize.ts`
  - `apps/axctl/src/otel/writer.ts`
  - `apps/axctl/src/otel/correlate.ts`
  - `apps/axctl/src/ingest/transcripts.ts`
  - `apps/axctl/src/ingest/derive-claude-subagents.ts`
  - `apps/axctl/src/ingest/stage/registry.ts`
  - `apps/axctl/src/project/harness.ts`
  - `packages/schema/src/schema.surql`
  - `docs/superpowers/plans/2026-06-15-otel-logs-ingestion.md`

## Current ax baseline

ax already has the right foundation:

- Claude transcript ingest reads `~/.claude/projects/<project>/<session>.jsonl`, normalizes sessions, turns, tool calls, skill invocations, TodoWrite plan snapshots, file edit evidence, token usage, thinking counters, compactions, provider events, and hook evidence.
- Claude subagent ingest walks `<session>/subagents/agent-*.jsonl`, creates child sessions, relates `spawned` edges, and ingests child turns/tools/plans/tokens.
- OTel receiver/storage already supports metrics, spans, and logs: `otel_metric_point`, `otel_span`, and `otel_log_event` are written and correlated to sessions by `telemetry_of`.
- The dashboard/insight layer already consumes telemetry cost and latency in several places.
- The harness doctor scans coarse guidance/config sources, but mostly as file or directory revisions, not typed Claude Code configuration facts.

The gaps are not in the broad architecture. They are in signal activation, typed projection, and additional local Claude sidecars.

## Recommended additions

| Priority | Addition | Why it matters | Current gap | First slice |
| --- | --- | --- | --- | --- |
| P0 | Enable Claude Code OTel logs and broaden event projection | The docs say Claude exports events through OTel logs when `OTEL_LOGS_EXPORTER` is configured. Those events contain prompt correlation, tool results, permission decisions, API requests, MCP connection status, plugin load/install state, hook inventory, and compaction stats. | `applyClaudeOtelEnv` enables metrics only. `normalize.ts` currently allowlists only four Claude log event names. Existing internal docs explicitly left Claude Code log export as deferred. | Set `OTEL_LOGS_EXPORTER=otlp`, logs protocol, and `/v1/logs` endpoint in the Claude install config. Keep content-detail flags off by default. Expand Claude log allowlist and add typed event projections. |
| P0/P1 | Add optional Claude trace export and span rollups | Traces link one prompt to model requests, tool execution, hook waits, permission waits, and subagent spans. This is the cleanest source for latency and blocked-on-user analysis. | `otel_span` exists, but Claude install does not enable traces. Spans are stored generically with JSON attrs, without derived rollups. | Add an explicit opt-in install flag/env for `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` and `OTEL_TRACES_EXPORTER=otlp`; derive prompt/tool/subagent latency rollups from spans. |
| P1 | Add a `.claude` sidecar ingest stage | The docs list local sidecars beyond transcripts: `tool-results`, `file-history`, `plans`, `debug`, `paste-cache`, `image-cache`, `session-env`, `tasks`, `shell-snapshots`, backups, feedback bundles, `history.jsonl`, and `stats-cache.json`. These explain missing output, checkpoint/revert behavior, env/branch context, and retention gaps. | ax reads transcripts and subagent files well, but does not have a dedicated local sidecar stage. | Add `claude-sidecars` stage with metadata-first ingest. Store hashes, sizes, timestamps, content kind, and bounded excerpts only where already consistent with transcript policy. |
| P1 | Parse Claude configuration and instruction inventory as graph facts | The docs define scopes and precedence for managed, user, project, and local settings; they also identify rules, output styles, MCP config, workflows, subagents, skills, memory, and agent memory files. This directly affects why a session behaved a certain way. | `project/harness.ts` mostly records file/directory existence and content hashes. It does not type settings, permission rules, MCP servers, hooks, output styles, rules, workflows, or active scopes. | Add a `config_artifact` or `guidance_revision` extension that parses safe metadata by kind and links revisions to sessions by repo/scope/time. |
| P1 | Recognize Agent SDK as an entrypoint/provider | The Agent SDK runs Claude Code as a child process, passes through CLI telemetry, and can mirror transcripts through a SessionStore. SDK sessions may happen in CI, serverless, hosted apps, or multi-host deployments where `~/.claude/projects` is not the durable source. | Provider names do not distinguish SDK entrypoint, and ingest assumes local Claude transcript files. Plan extraction is still centered on TodoWrite, while current SDK docs say structured Task tools are the default. | Add `entrypoint=sdk` labeling or `claude_agent_sdk` provider rows. Offer an ax SessionStore adapter or `ax serve` append endpoint. Parse `TaskCreate`, `TaskUpdate`, `TaskGet`, and `TaskList` as plan/task snapshots. |
| P2 | Track surface and deployment attribution | Current docs cover CLI, IDE, Desktop, web/cloud, mobile remote control, Slack, GitHub/GitLab CI, routines, scheduled tasks, Bedrock, Vertex, Foundry, and LLM gateways. Comparing all as plain `claude` sessions hides important cost and quality differences. | ax stores provider and sometimes cwd/repo, but not a normalized Claude surface/deployment dimension. | Add `session.surface`, `session.entrypoint`, and `session.deployment_provider` from OTel resource attrs, transcript metadata when present, environment, and Agent SDK adapter labels. |
| P2 | Add docs drift watch for Claude Code harness semantics | The official docs index already has a "What's new" set, and pages like todo tracking show behavior shifts such as Task tools replacing TodoWrite. | Parser assumptions can silently go stale. | Add a lightweight `docs watch` or task brief generator that diffs `llms.txt`/selected docs hashes and flags pages touching telemetry, storage, tasks, sessions, settings, or `.claude`. |

## Cross-reference with Codex docs audit

Compared against `/Users/necmttn/Projects/ax/.claude/worktrees/codex-docs-analytics/docs/research/2026-06-17-codex-docs-analytics-audit.md`.

The Codex audit independently identifies the same harness-analytics shape. The implementation should avoid one-off Claude-only names where a provider-neutral projection would serve both harnesses.

| Shared theme | Codex audit finding | Claude finding | Cross-harness implication |
| --- | --- | --- | --- |
| OTel event retention | Codex branch keeps `codex.tool_decision` and `codex.tool_result`; next step is decision/result analytics. | Claude should enable `OTEL_LOGS_EXPORTER` and retain `claude_code.tool_decision`, `claude_code.tool_result`, `api_request`, hooks, MCP, plugin, and compaction events. | Build a shared `tool_decision` / `tool_result` projection over `otel_log_event.attrs`, with provider-specific attr adapters. |
| Run context | Codex `conversation_starts` already carries reasoning effort, approval policy, sandbox policy, MCP servers, auth mode, originator, terminal type, and version. | Claude OTel standard attrs and config files can expose session id, app version, permission mode changes, MCP/plugin state, model/effort, and SDK entrypoint. | Add a provider-neutral `run_context` or derived query before adding dashboard views. Use provider-specific extractors but common field names. |
| Surface normalization | Codex needs CLI TUI, `codex exec`, IDE/app-server, SDK, GitHub Action, cloud, app/web, and remote-hosted labels. | Claude needs CLI, IDE, Desktop, web/cloud, mobile remote, Slack, GitHub/GitLab CI, routines, scheduled tasks, and Agent SDK labels. | Define one `session.surface` taxonomy with provider-specific evidence, instead of separate ad hoc enums. |
| Config and instruction visibility | Codex wants AGENTS, custom prompts, rules, skills, memories/Chronicle, MCP instructions, plugins, and config policy. | Claude wants CLAUDE.md, settings scopes, permissions, hooks, MCP, skills, agents, output styles, rules, workflows, and memory. | Prefer a shared `instruction_artifact`/`config_artifact` shape: provider, scope, kind, path/name, hash, parse status, byte/token size, redacted attrs. |
| Approval, sandbox, and hooks | Codex exposes approval/sandbox policy in logs and tool decision/result events. | Claude exposes permission decisions, permission mode changes, hooks, and trace spans for blocked-on-user/tool execution. | Normalize approvals as decision facts independent of provider: tool, decision, source, policy scope, wait duration, result status. |
| Subagent lifecycle | Codex docs expose subagent roles, model/effort tuning, and `SubagentStart`/`SubagentStop` hooks. | Claude already has subagent JSONL derivation, plus trace nesting and SDK subagents. | Extend existing `spawned` semantics with optional model, effort, role/type, start/stop time, and source evidence for both providers. |
| Hosted/cloud ingestion | Codex local transcripts do not cover cloud, app/web, GitHub code review, Slack/Linear, Compliance API, or Analytics API. | Claude local transcripts do not cover every web/cloud/routine/mobile/SDK deployment unless telemetry or SessionStore captures it. | Treat hosted ingestion as provider adapters feeding common session/task/event tables, not as local transcript extensions. |
| Artifact signals | Codex browser, computer use, Appshots, Sites, and app-server artifacts should not collapse to generic turns. | Claude sidecars include tool-results, file-history, plans/tasks, paste/image caches, session-env, shell snapshots, and debug files. | Use a shared artifact metadata table with provider-specific kind values and conservative default content policy. |
| Provider and cost provenance | Codex needs ChatGPT/API key/access token/custom provider/Azure/Bedrock/proxy provenance. | Claude needs Bedrock/Vertex/Foundry/LLM gateway and Agent SDK/source attribution. | Add `deployment_provider`, `auth_mode`, `model_source`, and `pricing_source` fields or derived facts for both. |
| Docs drift | Codex audit is based on 83 docs sections and should be monitored for behavior changes. | Claude docs index has 148 pages and "What's new" pages that can change parser assumptions. | One docs drift script can support provider-specific watched slug lists and fail only when watched pages disappear or change hash. |

Cross-reference adjustments to the implementation plan:

- Task 2 should become a shared log-event projection if the Codex branch's `codex.tool_decision`/`codex.tool_result` work lands first; reuse its fixture patterns.
- Task 5 and Task 6 should keep schema names provider-aware but field names compatible with a future Codex config/artifact parser.
- Task 7 should not mint a separate Claude-only provider for SDK sessions; the Codex audit reaches the same conclusion for Codex SDK/App Server surfaces: keep provider stable and add entrypoint/surface labels.
- Task 8 should generalize to `check:harness-docs` once the Codex drift check exists, with Claude and Codex watched slug lists.

## P0: Claude OTel logs

Docs evidence:

- Monitoring says Claude Code exports metrics, events through logs/events, and optional traces through OTel: <https://code.claude.com/docs/en/monitoring-usage>.
- Quick-start config includes `OTEL_LOGS_EXPORTER=otlp`.
- Log-specific vars include `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL` and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`.
- Event docs define `prompt.id` correlation, `tool_result`, `api_request`, `api_error`, `tool_decision`, `permission_mode_changed`, `mcp_server_connection`, plugin events, hook events, and `compaction`.

Current ax evidence:

- `apps/axctl/src/otel/install-config.ts:3` to `:8` enables only metrics for Claude.
- `apps/axctl/src/otel/normalize.ts:65` to `:74` allowlists Claude logs only for `tool_decision`, `skill_activated`, `user_prompt`, and `api_error`.
- `apps/axctl/src/otel/writer.ts:21` to `:24` and `:76` to `:103` already write log rows.
- `apps/axctl/src/otel/correlate.ts:7` and `:44` to `:67` already correlate `otel_log_event` rows to sessions.
- `docs/superpowers/plans/2026-06-15-otel-logs-ingestion.md:500` to `:502` says Claude Code events need `OTEL_LOGS_EXPORTER=otlp` and were deferred.

Implementation slice:

1. In `applyClaudeOtelEnv`, add:
   - `OTEL_LOGS_EXPORTER=otlp`
   - `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL=http/json`
   - `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=<endpoint>/v1/logs`
2. Keep sensitive flags off by default:
   - leave `OTEL_LOG_USER_PROMPTS` unset
   - leave `OTEL_LOG_TOOL_CONTENT` unset
   - leave `OTEL_LOG_RAW_API_BODIES` unset
3. Add explicit opt-in for safer detail:
   - `AX_CLAUDE_OTEL_TOOL_DETAILS=1` can set `OTEL_LOG_TOOL_DETAILS=1`
   - do not enable raw API bodies from ax install
4. Expand `LOG_ALLOWLIST.claude` to include at least:
   - `claude_code.tool_result`
   - `claude_code.api_request`
   - `claude_code.api_refusal`
   - `claude_code.permission_mode_changed`
   - `claude_code.mcp_server_connection`
   - `claude_code.plugin_installed`
   - `claude_code.plugin_loaded`
   - `claude_code.hook_registered`
   - `claude_code.hook_execution_start`
   - `claude_code.hook_execution_complete`
   - `claude_code.hook_plugin_metrics`
   - `claude_code.compaction`
   - `claude_code.auth`
   - `claude_code.internal_error`
   - `claude_code.api_retries_exhausted`
   - `claude_code.feedback_survey`
5. Add typed projection helpers over `attrs`, either as columns on `otel_log_event` or as derived views/tables:
   - `prompt_id`, `event_sequence`
   - `tool_use_id`, `tool_name`, `decision`, `decision_source`, `success`, `error_type`
   - `cost_usd`, `request_id`, `query_source`, `speed`, `effort`
   - `mcp_server_scope`, `transport_type`, `connection_status`
   - `plugin_scope`, `marketplace_official`
   - `hook_event`, `hook_type`, `hook_source`, `safe_mode`, hook counts
   - `pre_tokens`, `post_tokens`, `precompute_reuse`

Queries this unlocks:

- rejected tool attempts by source and tool
- permission mode churn by session
- API error/retry/refusal cost by model and query source
- MCP connection failure rate by scope and transport
- plugin and hook inventory by session
- compaction savings and compaction failure rate
- prompt-level event timeline using `prompt.id`

## P0/P1: Claude traces

Docs evidence:

- Monitoring describes traces as beta and off by default, enabled by `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` plus `OTEL_TRACES_EXPORTER`.
- Trace spans link prompts to API requests and tool executions.
- Agent SDK observability says the SDK delegates telemetry to the Claude Code CLI, which emits spans around model requests and tool execution.

Current ax evidence:

- `normalizeTrace` already stores generic spans with `trace_id`, `span_id`, `parent_span_id`, `session_id`, and duration.
- `otel_span` is in schema and included in correlation.
- The Claude installer does not turn traces on.

Implementation slice:

1. Add an opt-in install path, for example `ax install --claude-traces` or config/env-driven behavior:
   - `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`
   - `OTEL_TRACES_EXPORTER=otlp`
   - `OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/json`
   - `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=<endpoint>/v1/traces`
2. Add a derived query/table that projects:
   - prompt wall time
   - model request duration and TTFT when present
   - tool execution duration
   - permission wait duration
   - hook duration
   - subagent span nesting
3. Join to transcript tool calls by `session.id` plus `tool_use_id`.

## P1: `.claude` sidecar ingest

Docs evidence:

- `.claude` directory docs list authored config plus application data.
- Application data includes transcript JSONL, subagent transcripts, `tool-results`, `file-history`, `plans`, `debug`, `paste-cache`, `image-cache`, `session-env`, `tasks`, `shell-snapshots`, backups, and feedback bundles.
- Sessions docs note transcript retention and skip controls, so absence of transcripts can itself be a harness health signal.

Current ax evidence:

- `transcripts.ts` reads main transcript JSONL and extracts normalized facts.
- `derive-claude-subagents.ts` reads subagent transcript files.
- The stage registry has no Claude sidecar stage.

Implementation slice:

Add `claude-sidecars` after `claude` and `subagents`:

- `tool-results/`: link spilled large outputs to `tool_call` by session/tool ID when possible; store size, MIME/content kind if inferable, hash, and bounded excerpt under existing privacy rules.
- `file-history/<session>/`: store snapshot metadata and diff-size facts; use it to distinguish tool-tracked edits from Bash edits that checkpointing cannot see.
- `plans/` and `tasks/`: store plan/task lifecycle metadata, especially if Task tools land outside the transcript shape ax currently expects.
- `session-env/`: store cwd, branch, selected env hints, and config dir provenance after redaction.
- `debug/`: opt-in ingest of diagnostic metadata for config/MCP/hook failures.
- `stats-cache.json`: compare Claude-side aggregate usage with ax cost estimates.
- `history.jsonl`: optional prompt-history metadata only; avoid raw prompt text by default.

Privacy rule: default to metadata, hashes, sizes, and bounded excerpts. Do not ingest raw paste/image cache content unless a future explicit local-only mode asks for it.

## P1: typed Claude config inventory

Docs evidence:

- `.claude` directory docs map settings, hooks, skills, agents, workflows, MCP config, output styles, commands, rules, memory, and plugins to on-disk locations.
- Settings docs define managed, user, project, and local scopes and precedence.
- Settings docs also say most setting edits hot-reload and emit ConfigChange hook activity, while some fields only apply on restart.

Current ax evidence:

- `project/harness.ts:36` to `:47` scans coarse repo/global guidance paths.
- `project/harness.ts:135` to `:192` records content hashes but does not type settings or config semantics.
- `skills.ts`, `commands.ts`, and `agent-def.ts` already have more specialized catalog stages, so a config stage can follow that style.

Implementation slice:

Add typed config facts:

- `claude_settings_revision`: scope, path, content hash, schema parse status, model, effort, output style, auto compact, auto mode, fast mode, env keys, hook count, MCP allowlist count, permission rule counts.
- `claude_permission_rule`: allow/ask/deny, tool, matcher, source scope, managed flag.
- `claude_hook_config`: event, matcher, command hash, source scope, plugin source.
- `claude_mcp_server_config`: server name hash, scope, transport, plugin flag.
- `claude_instruction_artifact`: CLAUDE.md, rules, output styles, agent memory, workflow script, command, skill, subagent definition, token/byte size, scope.
- `claude_worktree_policy`: `.worktreeinclude` presence and pattern count.

Queries this unlocks:

- which config revision was active when this session ran
- which hooks or permission rules correlate with blocked tools or failures
- whether managed policy caused a denial
- whether prompt/context bloat comes from memory, skills, rules, output styles, or workflows
- whether hot-reloaded settings changed during a session

## P1: Agent SDK support

Docs evidence:

- Agent SDK observability says the SDK runs the Claude Code CLI as a child process and the CLI exports the telemetry.
- Session storage docs define a SessionStore interface that mirrors local JSONL transcript entries to external storage.
- Session storage docs note the mirror is best-effort and cannot combine with `persistSession: false`; file-history checkpoint blobs are not mirrored.
- Todo tracking docs say current TypeScript SDK and Claude Code versions use structured Task tools instead of `TodoWrite`.
- User-input docs distinguish approval requests and `AskUserQuestion`, both via `canUseTool`.

Current ax evidence:

- `AgentProviderName` has `claude`, but no distinct SDK provider/entrypoint.
- Transcript ingest normalizes `TodoWrite` plan snapshots.
- Existing provider events can probably represent SDK-derived transcript entries without a new graph model.

Implementation slice:

1. Add session labels:
   - `entrypoint="sdk"`
   - optional `sdk_language`, `sdk_version`, `host_app`
2. Offer an adapter package or endpoint:
   - `@ax/claude-agent-sdk-session-store`
   - or `POST /api/claude/session-store/append` on `ax serve`
3. Represent SessionStore keys:
   - `projectKey`
   - `sessionId`
   - optional `subpath` for subagents and sidecars
4. Parse Task tools into the existing plan snapshot model:
   - `TaskCreate`
   - `TaskUpdate`
   - `TaskGet`
   - `TaskList`
5. Add `AskUserQuestion` and approval wait facts:
   - requested tool/question
   - wait duration where available from traces/events
   - outcome: allowed, denied, deferred, answered

## Lower ROI or avoid

- Do not enable `OTEL_LOG_RAW_API_BODIES` by default. It is high-sensitivity and not needed for harness analytics.
- Do not ingest raw paste/image caches by default.
- Do not rebuild Anthropic's team analytics dashboard. ax's advantage is local, cross-harness, transcript-plus-telemetry graph analysis.
- Do not treat every docs surface as a new parser. Many pages are reference or deployment context and only need a normalized `surface` or `deployment_provider` label.

## Suggested issue breakdown

1. `claude-otel-logs`: enable Claude log export, broaden allowlist, add typed projections and tests.
2. `claude-task-tools`: parse Task tools into plan/task snapshots and preserve TodoWrite compatibility.
3. `claude-sidecars`: ingest `tool-results`, `file-history`, `session-env`, `plans`, and `tasks` metadata.
4. `claude-config-graph`: typed settings, permission rules, hooks, MCP, output styles, rules, workflows, and instruction artifact inventory.
5. `claude-otel-traces`: opt-in trace export and span rollups.
6. `claude-agent-sdk-entrypoint`: SessionStore adapter or append endpoint plus SDK entrypoint labels.
7. `claude-docs-drift`: periodic docs index diff brief for harness-affecting pages.

## Coverage appendix

Categories:

- `signal`: direct analytics signal or ingest source.
- `surface`: entrypoint, environment, or deployment attribution.
- `config`: configuration/instruction inventory.
- `sdk`: Agent SDK provider/adapter behavior.
- `cost`: model, cost, token, or provider metadata.
- `reference`: useful context, no immediate new graph surface.
- `drift`: watch for future parser/schema changes.

### Core docs, 105 pages

- `admin-setup`: cost, config. Enterprise deployment policies can inform managed-settings attribution.
- `advisor`: signal. Advisor model usage should become model/request attribution if exposed in telemetry/config.
- `agent-teams`: surface. Multi-agent teams need parent/team/session grouping if local artifacts become visible.
- `agent-view`: surface. Agent view should map to a UI entrypoint/surface label.
- `agents`: surface. Parallel-agent comparison reinforces spawned/session relationship queries already present.
- `amazon-bedrock`: cost. Deployment provider affects model IDs, cost, error semantics, and telemetry availability.
- `analytics`: cost. Reference for what team analytics covers; ax should not duplicate it wholesale.
- `authentication`: reference. Auth failures are better captured through OTel auth/internal error events.
- `auto-mode-config`: config. Auto mode config should be parsed as permission/sandbox policy context.
- `best-practices`: reference. Useful for interpretation, no direct parser.
- `champion-kit`: reference. Adoption material, no local harness signal.
- `changelog`: drift. Watch for harness behavior changes.
- `channels`: surface. Channel-pushed events may explain non-user prompt origins.
- `channels-reference`: surface. Channel metadata can become prompt/event source attribution.
- `checkpointing`: signal. Checkpoint/file-history facts should enrich edit and revert analytics.
- `chrome`: surface. Browser automation sessions need surface/tool attribution.
- `claude-code-on-the-web`: surface. Web/cloud sessions need remote/teleport/source attribution.
- `claude-directory`: signal. Primary source for sidecar and config inventory.
- `claude-platform-on-aws`: cost. Deployment provider attribution.
- `cli-reference`: reference. Flags can become session-start metadata when visible.
- `code-review`: surface. Automated review sessions need workflow/source labels.
- `commands`: config. Built-in/custom command inventory and command source matter for prompt/event analysis.
- `common-workflows`: reference. No new store.
- `communications-kit`: reference. No local harness signal.
- `computer-use`: surface. GUI/computer-use sessions need surface/tool labels.
- `context-window`: signal. Context consumers, compaction, and cache behavior connect to OTel compaction and token facts.
- `costs`: cost. Reinforces token/cost model and cache attribution.
- `data-usage`: config. Privacy/retention constraints for ingest defaults.
- `debug-your-config`: config. Suggests typed config diagnostics and loaded-config evidence.
- `deep-links`: surface. Deep-link launches should label session origin if exposed.
- `desktop`: surface. Desktop has parallel sessions, side chats, previews, PR monitoring; label separately from CLI.
- `desktop-quickstart`: surface. Desktop entrypoint.
- `desktop-scheduled-tasks`: surface. Scheduled desktop tasks need scheduled-source labels.
- `devcontainer`: surface. Container/devcontainer environment attribution.
- `discover-plugins`: config. Plugin inventory and marketplace provenance.
- `env-vars`: config. Env var precedence should be captured for telemetry/settings behavior.
- `errors`: signal. Error taxonomy can classify transcript/OTel failures.
- `fast-mode`: cost. Speed/fast-mode attribution belongs on API request/session facts.
- `features-overview`: reference. Decision map only.
- `fullscreen`: reference. UI rendering setting, low analytics value.
- `github-actions`: surface. CI entrypoint attribution.
- `github-enterprise-server`: surface. Enterprise GitHub integration attribution.
- `gitlab-ci-cd`: surface. CI entrypoint attribution.
- `glossary`: reference. Terminology.
- `goal`: signal. Goal lifecycle should be extracted when transcript/tool metadata exposes it.
- `google-vertex-ai`: cost. Deployment provider attribution.
- `headless`: surface. Programmatic CLI sessions need headless/source labels.
- `hooks`: signal. Hook config, hook execution, and hook OTel events are high-value analytics.
- `hooks-guide`: signal. Same as hooks; useful for hook effect taxonomy.
- `how-claude-code-works`: reference. Model of agent loop, no new parser by itself.
- `interactive-mode`: surface. Interactive-only actions such as permission mode changes and key-driven state.
- `jetbrains`: surface. IDE entrypoint.
- `keybindings`: reference. Low analytics value except config inventory.
- `large-codebases`: config. Nested instruction and sparse/worktree setup can affect context and repo scoping.
- `legal-and-compliance`: reference. Policy background.
- `llm-gateway`: cost. Provider/gateway attribution and error semantics.
- `managed-mcp`: config. Managed MCP allowlists are first-class config facts.
- `mcp`: signal. MCP tool/server attribution and failures matter.
- `mcp-quickstart`: config. MCP config discovery.
- `memory`: config. CLAUDE.md and auto memory should be measured as instruction surface.
- `microsoft-foundry`: cost. Deployment provider attribution.
- `model-config`: cost. Model alias/config attribution.
- `monitoring-usage`: signal. Highest-value telemetry page: logs, metrics, traces, event schema.
- `network-config`: surface. Proxy/network setup can explain API failures but mostly deployment metadata.
- `output-styles`: config. Output style is instruction/system-prompt context and startup-only setting.
- `overview`: reference. Product scope.
- `permission-modes`: signal. Permission mode transitions and grants are analytics signals.
- `permissions`: config. Permission rules and decisions should be typed and correlated.
- `platforms`: surface. Normalized surface dimension.
- `plugin-dependencies`: config. Plugin dependency/version inventory.
- `plugin-hints`: reference. Low local analytics value.
- `plugin-marketplaces`: config. Marketplace provenance.
- `plugins`: config. Plugin-provided skills, agents, hooks, MCP servers.
- `plugins-reference`: config. Plugin schema and component inventory.
- `prompt-caching`: cost. Cache hit/cost attribution and compaction/cache effects.
- `prompt-library`: reference. No local harness parser.
- `quickstart`: reference. No new parser.
- `remote-control`: surface. Remote/mobile continuation source.
- `routines`: surface. Scheduled/cloud routine origin labels.
- `sandbox-environments`: surface. Sandbox environment attribution.
- `sandboxing`: config. Sandboxed Bash policy and tool mode attribution.
- `scheduled-tasks`: surface. Scheduled-source labels.
- `security`: config. Security settings and audit constraints.
- `security-guidance`: config. Plugin/hook/source attribution.
- `server-managed-settings`: config. Server-managed settings provenance.
- `sessions`: signal. Transcript location, session naming, branch/fork grouping, retention/skip controls.
- `settings`: config. Scope/precedence/hot-reload model for config graph.
- `setup`: reference. Install environment only.
- `skills`: signal. Skill catalog and invocation analysis already exist; add plugin/source/load detail where missing.
- `slack`: surface. Slack entrypoint.
- `statusline`: signal. Statusline command can be a hook/config inventory item and usage surface.
- `sub-agents`: signal. Subagent definitions and child sessions already partly supported; add typed definition/config linkage.
- `terminal-config`: reference. Low analytics value.
- `third-party-integrations`: surface. Enterprise deployment context.
- `tools-reference`: reference. Tool taxonomy can refine tool_kind mapping.
- `troubleshoot-install`: reference. Install health only.
- `troubleshooting`: signal. Error categories can inform session health rules.
- `ultraplan`: surface. Cloud planning surface.
- `ultrareview`: surface. Review workflow source label.
- `voice-dictation`: surface. Input mode label if exposed.
- `vs-code`: surface. IDE entrypoint.
- `web-quickstart`: surface. Web entrypoint.
- `workflows`: config. Dynamic workflows should be inventoried and related to subagent/tool activity.
- `worktrees`: signal. Worktree/session/branch grouping.
- `zero-data-retention`: config. Data-retention mode affects available artifacts.

### Agent SDK docs, 30 pages

- `agent-sdk/agent-loop`: sdk, signal. Message/tool lifecycle alignment.
- `agent-sdk/claude-code-features`: sdk, config. SDK loading of Claude Code features.
- `agent-sdk/cost-tracking`: sdk, cost. Stream-level cost and token reporting.
- `agent-sdk/custom-tools`: sdk, signal. In-process MCP/custom tool attribution.
- `agent-sdk/file-checkpointing`: sdk, signal. Checkpoint/file-history facts and Bash blind spot.
- `agent-sdk/hooks`: sdk, signal. SDK hook behavior and control points.
- `agent-sdk/hosting`: sdk, surface. Hosted deployment topology.
- `agent-sdk/mcp`: sdk, signal. SDK MCP configuration and failures.
- `agent-sdk/migration-guide`: drift. SDK behavior/name changes.
- `agent-sdk/modifying-system-prompts`: sdk, config. System prompt and instruction-source attribution.
- `agent-sdk/observability`: sdk, signal. SDK telemetry flows through CLI OTel.
- `agent-sdk/overview`: sdk, surface. SDK entrypoint.
- `agent-sdk/permissions`: sdk, config. Permission modes, hooks, and callback decisions.
- `agent-sdk/plugins`: sdk, config. Plugin loading under SDK.
- `agent-sdk/python`: sdk. API reference for adapter design.
- `agent-sdk/quickstart`: sdk. Entry-level SDK behavior.
- `agent-sdk/secure-deployment`: sdk, surface. Hosted isolation/deployment labels.
- `agent-sdk/session-storage`: sdk, signal. SessionStore append/load mirror opportunity.
- `agent-sdk/sessions`: sdk, signal. Resume/fork/session lifecycle.
- `agent-sdk/skills`: sdk, signal. Skill loading/invocation under SDK.
- `agent-sdk/slash-commands`: sdk, signal. Command origin and slash-command attribution.
- `agent-sdk/streaming-output`: sdk, signal. Real-time event stream source.
- `agent-sdk/streaming-vs-single-mode`: sdk, signal. Input mode affects turn semantics.
- `agent-sdk/structured-outputs`: sdk, signal. Output validation/failure facts.
- `agent-sdk/subagents`: sdk, signal. SDK subagent definitions and invocation.
- `agent-sdk/todo-tracking`: sdk, signal. Task tools replacing TodoWrite.
- `agent-sdk/tool-search`: sdk, signal. Tool-search/load decisions and tool catalog scale.
- `agent-sdk/typescript`: sdk. API reference for adapter design.
- `agent-sdk/typescript-v2-preview`: drift. Removed API, useful only for migration/drift.
- `agent-sdk/user-input`: sdk, signal. Approval and `AskUserQuestion` wait/outcome facts.

### What's new docs, 13 pages

- `whats-new/2026-w13`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w14`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w15`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w16`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w17`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w18`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w19`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w20`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w21`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w22`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w23`: drift. Scan for harness/parser-affecting changes.
- `whats-new/2026-w24`: drift. Scan for harness/parser-affecting changes.
- `whats-new/index`: drift. Index for future change monitoring.

## Source links

- Official docs index: <https://code.claude.com/docs/llms.txt>
- Monitoring: <https://code.claude.com/docs/en/monitoring-usage>
- `.claude` directory: <https://code.claude.com/docs/en/claude-directory>
- Sessions: <https://code.claude.com/docs/en/sessions>
- Settings: <https://code.claude.com/docs/en/settings>
- Agent SDK observability: <https://code.claude.com/docs/en/agent-sdk/observability>
- Agent SDK session storage: <https://code.claude.com/docs/en/agent-sdk/session-storage>
- Agent SDK todo tracking: <https://code.claude.com/docs/en/agent-sdk/todo-tracking>
- Agent SDK file checkpointing: <https://code.claude.com/docs/en/agent-sdk/file-checkpointing>
- Agent SDK user input: <https://code.claude.com/docs/en/agent-sdk/user-input>
