# Shared Harness Analytics Plan

## Approach

Implement the roadmap in small vertical slices. Keep provider-specific ingest at the edges, then normalize into shared facts so Claude and Codex can be compared directly without duplicating analytics surfaces.

Detailed implementation reference: `docs/superpowers/plans/2026-06-17-claude-harness-analytics-improvements.md`.

## Ordered Steps

1. Enable Claude OTLP log parity.
   - Modify `apps/axctl/src/otel/install-config.ts`.
   - Add tests in `apps/axctl/src/otel/install-config.test.ts`.
   - Set `OTEL_LOGS_EXPORTER=otlp`, log protocol, and `/v1/logs` endpoint.
   - Do not set `OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_TOOL_CONTENT`, or `OTEL_LOG_RAW_API_BODIES`.

2. Broaden Claude log event retention.
   - Modify `apps/axctl/src/otel/normalize.ts`.
   - Add fixtures/tests in `apps/axctl/src/otel/normalize.test.ts`.
   - Keep documented Claude event families: tool result, API request/refusal/error, permission mode changes, MCP connection, plugin events, hook events, compaction, auth/internal error/retries/feedback.

3. Add shared surface classification.
   - Create `apps/axctl/src/queries/harness-surface.ts`.
   - Add classifier tests for Claude SDK/Desktop/cloud and Codex CLI/exec/app-server/GitHub Action.
   - Output `surface`, `entrypoint`, and `deploymentProvider`.

4. Add shared run context projection.
   - Add `harness_run_context` schema in `packages/schema/src/schema.surql`.
   - Register it in `apps/axctl/src/queries/insights.ts`.
   - Create `apps/axctl/src/queries/harness-run-context.ts`.
   - Project Codex `conversation_starts` attrs and Claude log/resource/transcript fallbacks into common fields.

5. Add shared tool event projection.
   - Add `harness_tool_event` schema in `packages/schema/src/schema.surql`.
   - Register it in `apps/axctl/src/queries/insights.ts`.
   - Create `apps/axctl/src/queries/harness-tool-events.ts`.
   - Project Claude and Codex tool decision/result/request/permission facts into common fields.

6. Normalize Claude Task tools into plan snapshots.
   - Modify `apps/axctl/src/ingest/plans.ts` and `apps/axctl/src/ingest/transcripts.ts`.
   - Add tests for `TaskCreate`, `TaskUpdate`, deleted/abandoned tasks, and defensive id aliases.
   - Preserve TodoWrite compatibility.

7. Add optional Claude trace export and span rollups.
   - Add an opt-in trace env helper in `apps/axctl/src/otel/install-config.ts`.
   - Create `apps/axctl/src/otel/span-rollup.ts`.
   - Derive prompt wall time, model request duration, tool execution, permission wait, hook duration, and subagent nesting.

8. Add metadata-only Claude sidecar ingest.
   - Create `apps/axctl/src/ingest/claude-sidecars.ts`.
   - Add `claude_sidecar_artifact` schema.
   - Discover `tool-results`, `file-history`, `plans`, `tasks`, `session-env`, `shell-snapshots`, `stats-cache.json`, and `debug` metadata.

9. Add typed guidance/config inventory.
   - Create `apps/axctl/src/ingest/claude-config.ts`.
   - Add a provider-compatible config artifact schema.
   - Parse safe metadata from settings, permissions, hooks, MCP, output styles, rules, workflows, skills, agents, memory, and plugins.

10. Add SDK and hosted ingestion seams.
    - Create `apps/axctl/src/sdk/session-store.ts` for Claude Agent SDK SessionStore keys and append payloads.
    - Keep provider stable as `claude` with entrypoint/surface labels.
    - Leave Codex hosted/app-server/compliance ingestion as a follow-up spike once local projections are in place.

11. Add shared harness docs drift check.
    - Create `scripts/check-harness-docs-drift.ts`.
    - Parse Claude `llms.txt` and Codex manual `Source:` sections.
    - Watch high-risk docs slugs for both providers.
    - Add `check:harness-docs` to `package.json`.

## Verification

Run focused tests as each step lands. Before completion, run:

```bash
bun test apps/axctl/src/otel/install-config.test.ts apps/axctl/src/otel/normalize.test.ts apps/axctl/src/queries/harness-surface.test.ts apps/axctl/src/queries/harness-run-context.test.ts apps/axctl/src/queries/harness-tool-events.test.ts apps/axctl/src/ingest/plans.test.ts apps/axctl/src/ingest/transcripts.test.ts apps/axctl/src/otel/span-rollup.test.ts apps/axctl/src/ingest/claude-sidecars.test.ts apps/axctl/src/ingest/claude-config.test.ts apps/axctl/src/sdk/session-store.test.ts scripts/check-harness-docs-drift.test.ts
bun run typecheck
bun run check:harness-docs
```

## Risks

- OTel attrs may differ by provider version. Keep parsers tolerant and store raw attrs JSON for later projection repair.
- Claude trace export is beta. Keep it opt-in and do not make trace availability a prerequisite for log-based analytics.
- Config and sidecar files can contain private data. Default to metadata, hashes, counts, names, and bounded excerpts only where existing policy allows.
- Hosted provider APIs may require auth and product availability. Do not block local analytics on hosted ingestion.
