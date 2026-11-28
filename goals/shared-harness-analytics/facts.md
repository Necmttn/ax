# Shared Harness Analytics Facts

- ax already has strong transcript ingest for Claude and Codex; the missing layer is typed runtime evidence projected from provider-specific telemetry, config, sidecars, and hosted surfaces into shared facts.
- Claude Code log export is not enabled by `ax install` yet; enabling logs must keep raw prompt, tool content, and raw API body telemetry off by default.
- Codex OTLP logs already preserve useful runtime context in `codex.conversation_starts`, and the Codex branch preserves `codex.tool_decision` and `codex.tool_result`.
- Claude and Codex should share a `harness_run_context` projection with common fields for surface, entrypoint, deployment provider, auth/provider, model/effort, approval/sandbox/permission, MCP, app version, and terminal type.
- Claude and Codex should share a `harness_tool_event` projection for tool decisions, results, request events, permission waits, tool identity, decision source, success/failure, error type, duration, prompt id, and tool-use id.
- Surface normalization must distinguish local interactive CLI, noninteractive exec, IDE, desktop/app, web/cloud, app-server, SDK, GitHub Action or CI, Slack/Linear connectors, remote-hosted tasks, and unknown surfaces.
- Guidance and config analytics should be provider-neutral at the schema/query level, while provider-specific parsers handle Claude settings/CLAUDE.md/rules/workflows and Codex config/AGENTS/rules/prompts/memories/plugins.
- Sidecar and artifact ingest must default to metadata, hashes, sizes, timestamps, relation ids, and bounded excerpts; it must not ingest raw paste/image/cache/API bodies by default.
- Claude-specific follow-up work includes Task tool plan snapshots, optional trace rollups, `.claude` sidecar metadata, typed Claude config inventory, and Agent SDK SessionStore/entrypoint labels.
- Codex-specific follow-up work includes hosted/app-server/compliance/API investigation, artifact event metadata for browser/computer-use/appshots/sites, and subagent lifecycle facts when exposed by hooks, transcripts, or OTLP.
- The docs drift loop should watch both Claude and Codex high-risk docs pages for telemetry, storage, config/settings, sidecars/artifacts, tasks/plans, hooks, MCP, permissions/sandbox, subagents, SDK, and hosted/cloud behavior.
- Verification must include focused unit tests for every projection/parser plus repo typecheck and a docs drift check.
