# Shared Harness Analytics Goal

Implement the unified Claude/Codex harness analytics layer for ax. Move beyond already-strong transcript ingest by projecting provider-specific runtime evidence into shared typed facts for run context, tool lifecycle, surface/entrypoint, guidance/config provenance, sidecars/artifacts, task/subagent lifecycle, SDK/hosted entrypoints, and docs drift.

Use this goal from the `claude-code-docs-analytics` worktree with:

```bash
/goal goals/shared-harness-analytics/goal.md $superpowers:subagent-driven-development $tdd
```

## Required Source Material

Read these before implementation and keep them open during task planning:

- `goals/shared-harness-analytics/facts.md`
- `goals/shared-harness-analytics/plan.md`
- `docs/superpowers/reports/2026-06-17-claude-code-docs-harness-analytics.md`
- `docs/superpowers/plans/2026-06-17-claude-harness-analytics-improvements.md`
- `/Users/necmttn/Projects/ax/.claude/worktrees/codex-docs-analytics/docs/research/2026-06-17-codex-docs-analytics-audit.md`
- `/Users/necmttn/Projects/ax/.claude/worktrees/codex-docs-analytics/docs/superpowers/reports/2026-06-17-shared-harness-analytics-roadmap.md`

## Cross-Referenced Findings

- Claude review: Claude transcript ingest is strong, but `ax install` does not enable Claude Code OTLP logs yet. Claude docs identify log events for tool results, permission decisions, API requests/errors/refusals, MCP status, plugins, hooks, compaction, auth, retries, and feedback.
- Codex audit: Codex transcript ingest is strong, and `codex.conversation_starts` already carries high-value run context such as `reasoning_effort`, `reasoning_summary`, `approval_policy`, `sandbox_policy`, `mcp_servers`, `auth_mode`, `originator`, terminal type, app version, and model.
- Codex audit: the Codex branch preserves `codex.tool_decision` and `codex.tool_result`; if the execution branch does not contain that change, port it before building shared tool analytics.
- Shared roadmap: the common missing layer is typed run context, typed tool lifecycle events, typed guidance/config provenance, metadata-first sidecar/artifact evidence, task/subagent lifecycle facts, hosted/SDK ingestion seams, and docs drift watch.
- Cross-harness design requirement: keep provider-specific ingest at the edges and normalize into shared tables/query helpers so Claude and Codex can be compared directly.

## Scope

Deliver the slices below in order. Each slice must have focused tests and an isolated commit before moving on.

1. Enable Claude Code OTLP log export in install config.
2. Broaden Claude log event retention for documented event families.
3. Preserve or port Codex `codex.tool_decision` and `codex.tool_result` retention if absent.
4. Add shared surface, entrypoint, and deployment classification.
5. Add shared `harness_run_context`.
6. Add shared `harness_tool_event`.
7. Normalize Claude Task tools into existing plan snapshots.
8. Add optional Claude trace export and span rollups.
9. Add metadata-only Claude sidecar ingest.
10. Add typed guidance/config inventory using provider-compatible field names.
11. Add Claude Agent SDK SessionStore key/append helpers and SDK entrypoint labels.
12. Add shared Claude/Codex harness docs drift check.

## Constraints

- Do not enable raw prompt text, raw tool content, raw paste/image/cache content, or raw API body telemetry by default.
- Do not create separate Claude-only and Codex-only analytics surfaces when one shared projection can represent both.
- Do not block local analytics on hosted/cloud API work. Hosted ingestion can remain a documented spike once local projections are typed.
- Keep `AgentProviderName` stable for Claude and Codex unless there is a proven graph identity need. Prefer `surface`, `entrypoint`, and `deployment_provider` labels.
- Keep Surreal queries deref-free or batched when enriching telemetry-derived insights.
- Preserve existing transcript ingest, provider-event dual writes, and normalized `session`/`turn`/`tool_call` behavior.
- For Effect code, consult `effect-solutions` before writing or changing Effect patterns.

## Implementation Plan

### 1. Claude OTLP Log Export

Files:

- `apps/axctl/src/otel/install-config.ts`
- `apps/axctl/src/otel/install-config.test.ts`

Work:

- Update `applyClaudeOtelEnv` to set `OTEL_LOGS_EXPORTER=otlp`.
- Set `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL=http/json`.
- Set `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=<endpoint>/v1/logs`.
- Keep `OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_TOOL_CONTENT`, and `OTEL_LOG_RAW_API_BODIES` unset.
- Preserve idempotency when install config is applied repeatedly.

Verification:

```bash
bun test apps/axctl/src/otel/install-config.test.ts
```

Commit:

```bash
git add apps/axctl/src/otel/install-config.ts apps/axctl/src/otel/install-config.test.ts
git commit -m "feat(otel): enable claude log export"
```

### 2. Claude and Codex Log Event Retention

Files:

- `apps/axctl/src/otel/normalize.ts`
- `apps/axctl/src/otel/normalize.test.ts`
- `apps/axctl/src/otel/log-event-projection.ts`
- `apps/axctl/src/otel/log-event-projection.test.ts`

Work:

- Expand `LOG_ALLOWLIST.claude` for documented event families: `claude_code.tool_result`, `claude_code.api_request`, `claude_code.api_refusal`, `claude_code.permission_mode_changed`, `claude_code.mcp_server_connection`, `claude_code.plugin_installed`, `claude_code.plugin_loaded`, `claude_code.hook_registered`, `claude_code.hook_execution_start`, `claude_code.hook_execution_complete`, `claude_code.hook_plugin_metrics`, `claude_code.compaction`, `claude_code.auth`, `claude_code.internal_error`, `claude_code.api_retries_exhausted`, and `claude_code.feedback_survey`.
- Preserve existing Claude events already retained.
- Verify `LOG_ALLOWLIST.codex` includes `codex.tool_decision` and `codex.tool_result`; port the Codex audit branch change if missing.
- Add a pure projection helper that safely reads selected attrs from `otel_log_event.attrs` without requiring raw-body telemetry.

Verification:

```bash
bun test apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.test.ts
```

Commit:

```bash
git add apps/axctl/src/otel/normalize.ts apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.ts apps/axctl/src/otel/log-event-projection.test.ts
git commit -m "feat(otel): project harness log events"
```

### 3. Shared Surface Classifier

Files:

- `apps/axctl/src/queries/harness-surface.ts`
- `apps/axctl/src/queries/harness-surface.test.ts`

Work:

- Add a pure classifier that returns `surface`, `entrypoint`, and `deploymentProvider`.
- Cover Codex evidence from `originator`, OTLP `service.name`, command context, app-server, SDK, GitHub Action, app/web, cloud, remote-host, and exec/noninteractive signals.
- Cover Claude evidence from CLI, IDE, Desktop, web/cloud, CI, Slack/GitHub/GitLab, Agent SDK, OTel resource attrs, and session labels.
- Include `unknown` as an explicit fallback.

Shared taxonomy:

- `surface`: `cli`, `exec`, `ide`, `desktop`, `app`, `web_cloud`, `app_server`, `sdk`, `github_action`, `ci`, `slack`, `linear`, `remote_host`, `browser_computer_use`, `unknown`
- `entrypoint`: `local_interactive`, `local_noninteractive`, `hosted_task`, `embedded_sdk`, `automation`, `ci`, `connector`, `unknown`
- `deploymentProvider`: `local`, `openai_hosted`, `anthropic_hosted`, `bedrock`, `vertex`, `azure_openai_proxy`, `custom_gateway`, `unknown`

Verification:

```bash
bun test apps/axctl/src/queries/harness-surface.test.ts
```

Commit:

```bash
git add apps/axctl/src/queries/harness-surface.ts apps/axctl/src/queries/harness-surface.test.ts
git commit -m "feat(analytics): classify harness surfaces"
```

### 4. Shared Run Context Projection

Files:

- `packages/schema/src/schema.surql`
- `apps/axctl/src/queries/insights.ts`
- `apps/axctl/src/queries/harness-run-context.ts`
- `apps/axctl/src/queries/harness-run-context.test.ts`

Work:

- Add `harness_run_context` as a session-level typed projection.
- Project Codex `codex.conversation_starts` attrs into common fields.
- Project Claude log/resource/transcript fallbacks into the same fields.
- Store raw attrs as JSON string for repairability, but expose typed columns for common queries.

Fields:

- `session`, `harness`, `surface`, `entrypoint`, `deployment_provider`, `auth_mode`, `model_provider`, `model`, `reasoning_effort`, `reasoning_summary`, `approval_policy`, `sandbox_policy`, `permission_profile`, `web_search_mode`, `mcp_servers`, `app_version`, `terminal_type`, `source_event`, `attrs`, `observed_at`

Verification:

```bash
bun test apps/axctl/src/queries/harness-run-context.test.ts apps/axctl/src/queries/harness-surface.test.ts apps/axctl/src/queries/insights.test.ts
```

Commit:

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/queries/harness-run-context.ts apps/axctl/src/queries/harness-run-context.test.ts
git commit -m "feat(analytics): add harness run context projection"
```

### 5. Shared Tool Event Projection

Files:

- `packages/schema/src/schema.surql`
- `apps/axctl/src/queries/insights.ts`
- `apps/axctl/src/queries/harness-tool-events.ts`
- `apps/axctl/src/queries/harness-tool-events.test.ts`

Work:

- Add `harness_tool_event`.
- Normalize Claude and Codex tool decision, result, request, and permission-wait facts.
- Link to `tool_call`, `agent_event`, or `otel_log_event` when the source evidence allows it.
- Preserve provider-specific attrs as JSON string.

Fields:

- `session`, `harness`, `event_kind`, `tool_name`, `tool_call`, `provider_event`, `otel_event`, `prompt_id`, `tool_use_id`, `decision`, `decision_source`, `success`, `error_type`, `duration_ms`, `attrs`, `observed_at`

Verification:

```bash
bun test apps/axctl/src/queries/harness-tool-events.test.ts apps/axctl/src/queries/insights.test.ts
```

Commit:

```bash
git add packages/schema/src/schema.surql apps/axctl/src/queries/insights.ts apps/axctl/src/queries/harness-tool-events.ts apps/axctl/src/queries/harness-tool-events.test.ts
git commit -m "feat(analytics): add harness tool event projection"
```

### 6. Claude Task Tools Into Plan Snapshots

Files:

- `apps/axctl/src/ingest/plans.ts`
- `apps/axctl/src/ingest/plans.test.ts`
- `apps/axctl/src/ingest/transcripts.ts`
- `apps/axctl/src/ingest/transcripts.test.ts`
- `apps/axctl/src/ingest/transcripts.parity.test.ts` if capability strings change
- `apps/axctl/src/ingest/evidence-writers.ts`
- `apps/axctl/src/ingest/evidence-writers.test.ts`

Work:

- Normalize `TaskCreate`, `TaskUpdate`, `TaskGet`, and `TaskList` where transcript shape exposes them.
- Preserve TodoWrite compatibility.
- Preserve task identity with stable external ids. Do not collapse multiple TaskUpdate items just because provider events emit `seq: 1`.
- Treat deleted, abandoned, completed, and active task states consistently with existing plan snapshot semantics.
- Keep provider-specific parsing isolated in plan/transcript normalization.

Verification:

```bash
bun test apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/evidence-writers.test.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/ingest/transcripts.parity.test.ts
```

Commit:

```bash
git add apps/axctl/src/ingest/plans.ts apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/transcripts.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/ingest/transcripts.parity.test.ts apps/axctl/src/ingest/evidence-writers.ts apps/axctl/src/ingest/evidence-writers.test.ts
git commit -m "feat(claude): ingest task tool plan snapshots"
```

### 7. Optional Claude Trace Export and Span Rollups

Files:

- `apps/axctl/src/otel/install-config.ts`
- `apps/axctl/src/otel/install-config.test.ts`
- `apps/axctl/src/otel/span-rollup.ts`
- `apps/axctl/src/otel/span-rollup.test.ts`

Work:

- Add explicit opt-in trace config. Do not enable Claude enhanced telemetry by default.
- When opted in, set `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`, `OTEL_TRACES_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/json`, and `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=<endpoint>/v1/traces`.
- Add rollups over stored `otel_span` rows for prompt wall time, model request duration, tool duration, permission wait duration, hook duration, and subagent nesting.
- Keep trace availability optional; log-based analytics must still work without traces.

Verification:

```bash
bun test apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/span-rollup.test.ts
```

Commit:

```bash
git add apps/axctl/src/otel/install-config.ts apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/span-rollup.ts apps/axctl/src/otel/span-rollup.test.ts
git commit -m "feat(otel): add optional claude trace rollups"
```

### 8. Metadata-Only Claude Sidecar Ingest

Files:

- `packages/schema/src/schema.surql`
- `apps/axctl/src/ingest/claude-sidecars.ts`
- `apps/axctl/src/ingest/claude-sidecars.test.ts`
- `apps/axctl/src/ingest/stage/registry.ts`

Work:

- Add a `claude-sidecars` stage after Claude transcript and subagent ingest.
- Discover `.claude` sidecars: `tool-results`, `file-history`, `plans`, `tasks`, `session-env`, `shell-snapshots`, `stats-cache.json`, and `debug`.
- Store metadata only: kind, path hash or safe relative path, size, mtime, content hash, session relation when available, relation ids, and bounded excerpts only where existing transcript policy already allows them.
- Do not ingest raw paste cache, image cache, raw API bodies, or large tool outputs by default.

Verification:

```bash
bun test apps/axctl/src/ingest/claude-sidecars.test.ts
```

Commit:

```bash
git add packages/schema/src/schema.surql apps/axctl/src/ingest/claude-sidecars.ts apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/stage/registry.ts
git commit -m "feat(claude): ingest sidecar metadata"
```

### 9. Typed Guidance and Config Inventory

Files:

- `packages/schema/src/schema.surql`
- `apps/axctl/src/ingest/claude-config.ts`
- `apps/axctl/src/ingest/claude-config.test.ts`
- `apps/axctl/src/ingest/stage/registry.ts`
- Existing guidance/catalog modules only if registration requires integration

Work:

- Add provider-compatible config/guidance artifact facts rather than Claude-only query names where possible.
- Parse safe metadata from Claude settings, permission rules, hooks, MCP config, output styles, rules, workflows, skills, agents/subagents, memory, plugins, and `.worktreeinclude`.
- Represent scope as `managed`, `system`, `user`, `project`, `local`, `plugin`, or `marketplace`.
- Store content hashes, parse status, byte/token size, command hashes, hook event names, matcher counts, MCP server names or hashes, enabled tool counts, model/effort overrides, and permission rule counts.
- Keep raw private bodies out of default ingest.

Verification:

```bash
bun test apps/axctl/src/ingest/claude-config.test.ts
```

Commit:

```bash
git add packages/schema/src/schema.surql apps/axctl/src/ingest/claude-config.ts apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/ingest/stage/registry.ts
git commit -m "feat(claude): ingest typed config inventory"
```

### 10. Claude SDK SessionStore and Entrypoint Helpers

Files:

- `apps/axctl/src/ingest/provider-events.ts`
- `apps/axctl/src/sdk/session-store.ts`
- `apps/axctl/src/sdk/session-store.test.ts`
- Any package export files needed to expose the helper

Work:

- Keep provider stable as `claude`; add `entrypoint="sdk"` and optional SDK metadata instead of minting a separate provider.
- Add SessionStore key helpers for `projectKey`, `sessionId`, and optional subpaths for subagents/sidecars.
- Add append payload types that can feed existing transcript/provider-event ingestion without changing graph identity.
- Add tests for key normalization and safe rejection of malformed keys.

Verification:

```bash
bun test apps/axctl/src/sdk/session-store.test.ts
```

Commit:

```bash
git add apps/axctl/src/ingest/provider-events.ts apps/axctl/src/sdk/session-store.ts apps/axctl/src/sdk/session-store.test.ts
git commit -m "feat(claude): add sdk session store helpers"
```

### 11. Shared Harness Docs Drift Check

Files:

- `scripts/check-harness-docs-drift.ts`
- `scripts/check-harness-docs-drift.test.ts`
- `package.json`
- Optional checked-in docs hash manifest if the script needs a baseline

Work:

- Add `bun run check:harness-docs`.
- Track Claude docs index pages and Codex manual `Source:` sections for high-risk harness pages: telemetry/monitoring, transcript/session storage, config/settings, sidecars/artifacts, tasks/plans, hooks, MCP, permissions/sandbox, subagents, SDK, hosted/cloud, managed policy, and provider/auth/cost pages.
- Emit a clear brief when watched pages change, disappear, or new high-risk pages appear.
- Keep the script deterministic in tests with local fixture input.
- Do not fail on network absence in unit tests. The runtime command can fetch live docs, but parser tests must be fixture-based.

Verification:

```bash
bun test scripts/check-harness-docs-drift.test.ts
bun run check:harness-docs
```

Commit:

```bash
git add scripts/check-harness-docs-drift.ts scripts/check-harness-docs-drift.test.ts package.json
git commit -m "feat(docs): watch harness docs drift"
```

## Final Verification

Run focused tests from each slice, then run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/normalize.test.ts apps/axctl/src/otel/log-event-projection.test.ts apps/axctl/src/queries/harness-surface.test.ts apps/axctl/src/queries/harness-run-context.test.ts apps/axctl/src/queries/harness-tool-events.test.ts apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/evidence-writers.test.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/ingest/transcripts.parity.test.ts apps/axctl/src/otel/span-rollup.test.ts apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/sdk/session-store.test.ts scripts/check-harness-docs-drift.test.ts
bun run typecheck
bun run check:harness-docs
```

Record any global test failures that are unrelated to the branch with command output and file/line references. Do not call the goal complete unless the focused tests, typecheck, and docs drift command have been run.

## Done Condition

The goal is complete when:

- Claude Code log export parity is implemented and tested with sensitive content flags off by default.
- Codex tool decision/result retention is present in the execution branch.
- Shared `harness_run_context`, `harness_tool_event`, and surface classifier exist with Claude and Codex fixtures.
- Claude Task tools, optional trace rollups, sidecar metadata, config inventory, SDK entrypoint helpers, and docs drift check are implemented or explicitly split into follow-up issues with links.
- The implementation follows the shared roadmap's architecture: provider-specific evidence at the edges, provider-neutral analytics facts in the middle.
- Final verification commands have been run and their results are captured in the final report.

## Out Of Scope

- Raw prompt/tool/API body capture by default.
- Raw paste/image/cache ingestion by default.
- A full hosted Codex Compliance/Analytics API integration.
- A full Claude hosted/cloud ingestion integration.
- New dashboard UX beyond any minimal query registration needed to verify the typed projections.
