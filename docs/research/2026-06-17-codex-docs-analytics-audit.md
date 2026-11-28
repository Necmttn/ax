# Codex docs analytics audit

Date: 2026-06-17

Source basis: refreshed the official Codex manual with the `openai-docs` helper.
The manual contained 83 `Source:` sections. This audit treats those sections as
the page inventory and maps each page to current or potential ax analytics.

## Current ax coverage

- Codex transcripts: `apps/axctl/src/ingest/codex.ts` normalizes sessions,
  turns, tool calls, plan snapshots, token usage, per-turn token usage,
  reasoning output tokens, compactions, provider events, and synthetic
  `codex:<tool>` skill invocations.
- Codex OTLP logs: `apps/axctl/src/otel/normalize.ts` maps `conversation.id` to
  `session_id`, lifts model/token/duration/status fields, and stores the full
  log attribute bag as JSON in `otel_log_event.attrs`.
- Existing Codex log fixtures already show high-value runtime context in
  `codex.conversation_starts`: `reasoning_effort`, `reasoning_summary`,
  `approval_policy`, `sandbox_policy`, `mcp_servers`, `auth_mode`,
  `originator`, `terminal.type`, and `app.version`.

## Implemented in this branch

Codex's Advanced Configuration docs say OTel logs include tool usage events:
`codex.tool_decision` and `codex.tool_result`.

Before this audit, ax's Codex OTLP allowlist kept `codex.sse_event`,
`codex.api_request`, `codex.user_prompt`, `codex.turn_ttft`, and
`codex.conversation_starts`, but dropped `codex.tool_decision` and
`codex.tool_result`. That meant approval decisions, denied tool calls, and
tool-result latency/success metadata could be emitted by Codex and still never
reach the graph.

Change shipped here:

- Keep `codex.tool_decision` and `codex.tool_result` in `normalizeLogs`.
- Add a regression test proving decision metadata remains in `attrs` and
  `duration_ms` is lifted for tool results.

## Ranked additions

1. **Run context fact table or derived view from `codex.conversation_starts`.**
   Promote selected log attrs into typed queryable fields: `originator`,
   `auth_mode`, `provider_name`, `reasoning_effort`, `reasoning_summary`,
   `approval_policy`, `sandbox_policy`, `mcp_servers`, `terminal.type`, and
   `app.version`. This unlocks comparisons like workspace-write vs full access,
   ChatGPT vs API key, MCP-enabled vs no-MCP, and CLI exec vs interactive CLI.
   Evidence pages: [Advanced Configuration](https://developers.openai.com/codex/config-advanced.md),
   [Agent approvals & security](https://developers.openai.com/codex/agent-approvals-security.md),
   [Sandbox](https://developers.openai.com/codex/concepts/sandboxing.md),
   [Permissions](https://developers.openai.com/codex/permissions.md), and
   [Managed configuration](https://developers.openai.com/codex/enterprise/managed-configuration.md).

2. **Tool approval/result analytics.** With `codex.tool_decision` and
   `codex.tool_result` now retained, derive decision rate, denial rate,
   config-vs-user decision source, result latency, and failed-tool rate by
   tool/surface/model. This makes Codex comparable to Claude hook/tool
   observability instead of only transcript-visible tool calls.
   Evidence pages: [Advanced Configuration](https://developers.openai.com/codex/config-advanced.md),
   [Hooks](https://developers.openai.com/codex/hooks.md), and
   [Auto-review](https://developers.openai.com/codex/concepts/sandboxing/auto-review.md).

3. **Codex surface normalization.** Add a small classifier over `originator`,
   resource `service.name`, session metadata, and command context to split
   Codex into CLI TUI, `codex exec`, IDE/app-server, SDK, GitHub Action, cloud,
   app/web, and remote-hosted runs where evidence exists. Today most analytics
   see only `source='codex'`, which hides major behavioral differences.
   Evidence pages: [Codex CLI](https://developers.openai.com/codex/cli.md),
   [Command line options](https://developers.openai.com/codex/cli/reference.md),
   [Codex IDE extension](https://developers.openai.com/codex/ide.md),
   [Codex App Server](https://developers.openai.com/codex/app-server.md),
   [Codex SDK](https://developers.openai.com/codex/sdk.md),
   [Codex GitHub Action](https://developers.openai.com/codex/github-action.md),
   and [Codex web](https://developers.openai.com/codex/cloud.md).

4. **Instruction and customization visibility.** Preserve which guidance
   surfaces affected a session: AGENTS files loaded/truncated, custom prompts,
   rules, skills, memories/Chronicle, MCP server instructions, and plugin
   bundled hooks/MCP. Store hashes and names, not private bodies by default.
   This explains behavior differences that otherwise look like model variance.
   Evidence pages: [Custom instructions with AGENTS.md](https://developers.openai.com/codex/guides/agents-md.md),
   [Custom Prompts](https://developers.openai.com/codex/custom-prompts.md),
   [Rules](https://developers.openai.com/codex/rules.md),
   [Agent Skills](https://developers.openai.com/codex/skills.md),
   [Memories](https://developers.openai.com/codex/memories.md),
   [Chronicle](https://developers.openai.com/codex/memories/chronicle.md),
   [Model Context Protocol](https://developers.openai.com/codex/mcp.md), and
   [Plugins](https://developers.openai.com/codex/plugins.md).

5. **Codex subagent lifecycle analytics.** Current ax dispatch economics are
   strongest for Claude-style subagent dispatches. Codex docs now expose
   subagent roles, model/effort tuning, and `SubagentStart`/`SubagentStop`
   hook events. Capture Codex subagent type, configured model/effort, start/stop
   timings, and parent linkage when those appear in transcript, hooks, or OTLP.
   Evidence pages: [Subagents concept](https://developers.openai.com/codex/concepts/subagents.md),
   [Subagents](https://developers.openai.com/codex/subagents.md), and
   [Hooks](https://developers.openai.com/codex/hooks.md).

6. **Hosted/cloud ingestion path.** Local transcript ingestion does not fully
   cover Codex cloud, app/web tasks, GitHub code review, Slack/Linear tasks, or
   enterprise audit logs. Investigate whether Compliance API / Analytics API /
   app-server APIs can supply task metadata into ax without requiring local
   transcript files.
   Evidence pages: [Governance](https://developers.openai.com/codex/enterprise/governance.md),
   [Codex code review in GitHub](https://developers.openai.com/codex/integrations/github.md),
   [Use Codex in Slack](https://developers.openai.com/codex/integrations/slack.md),
   [Use Codex in Linear](https://developers.openai.com/codex/integrations/linear.md),
   and [Codex App Server](https://developers.openai.com/codex/app-server.md).

7. **Browser, Computer Use, Appshots, and Sites artifact signals.** These pages
   imply non-shell work with screenshots, UI actions, sites, and app snapshots.
   If app-server/compliance logs expose these events, normalize them as
   artifact/tool evidence so UI-testing runs are not reduced to generic turns.
   Evidence pages: [Computer Use](https://developers.openai.com/codex/app/computer-use.md),
   [In-app browser](https://developers.openai.com/codex/app/browser.md),
   [Codex Chrome extension](https://developers.openai.com/codex/app/chrome-extension.md),
   [Appshots](https://developers.openai.com/codex/appshots.md), and
   [Sites](https://developers.openai.com/codex/sites.md).

8. **Config drift and managed-policy explanations.** Ingest selected config
   facts from active `config.toml`, project `.codex/config.toml`,
   `requirements.toml`, permission profiles, network/web-search settings, and
   managed hook policy. Use redacted/hashes for sensitive values. This would
   explain why a session could or could not use network, MCP, shell, or writes.
   Evidence pages: [Config basics](https://developers.openai.com/codex/config-basic.md),
   [Configuration Reference](https://developers.openai.com/codex/config-reference.md),
   [Sample Configuration](https://developers.openai.com/codex/config-sample.md),
   [Admin Setup](https://developers.openai.com/codex/enterprise/admin-setup.md),
   and [Managed configuration](https://developers.openai.com/codex/enterprise/managed-configuration.md).

9. **Provider/auth/cost provenance.** Distinguish ChatGPT, API-key, access-token,
   custom provider, OSS provider, Azure, Bedrock, and proxy-backed runs. This
   keeps cost and model analytics honest when Codex is not using the standard
   OpenAI provider/pricing path.
   Evidence pages: [Authentication](https://developers.openai.com/codex/auth.md),
   [Access tokens](https://developers.openai.com/codex/enterprise/access-tokens.md),
   [Environment variables](https://developers.openai.com/codex/environment-variables.md),
   [Codex Models](https://developers.openai.com/codex/models.md), and
   [Use Codex with Amazon Bedrock](https://developers.openai.com/codex/amazon-bedrock.md).

10. **Latency and workflow quality by context.** `codex.turn_ttft`,
    `codex.api_request`, `codex.sse_event`, and the new tool-result events can
    support TTFT, API retry/failure, response latency, and tool latency views by
    surface/model/sandbox. This pairs with existing churn/cost analytics.
    Evidence pages: [Speed](https://developers.openai.com/codex/speed.md),
    [Workflows](https://developers.openai.com/codex/workflows.md), and
    [Prompting](https://developers.openai.com/codex/prompting.md).

## Page inventory

| Page | Link | Audit action |
| --- | --- | --- |
| Codex | https://developers.openai.com/codex/overview.md | Product framing only; no new field. |
| Codex Pricing | https://developers.openai.com/codex/pricing.md | Inform cost provenance; no direct parser change. |
| Feature Maturity | https://developers.openai.com/codex/feature-maturity.md | Useful for risk labels on experimental surfaces. |
| Quickstart | https://developers.openai.com/codex/quickstart.md | Auth/surface context only. |
| Best practices | https://developers.openai.com/codex/learn/best-practices.md | Supports instruction/workflow quality signals. |
| Workflows | https://developers.openai.com/codex/workflows.md | Supports workflow/parallelism/subagent analytics. |
| Prompting | https://developers.openai.com/codex/prompting.md | Supports prompt/context-quality analytics. |
| Speed | https://developers.openai.com/codex/speed.md | Supports latency and context-pressure views. |
| FAQ | https://developers.openai.com/codex/security/faq.md | Security mode context; no direct event. |
| Codex Security plugin | https://developers.openai.com/codex/security/plugin.md | Plugin/security task surface; future hosted coverage. |
| Codex Security setup | https://developers.openai.com/codex/security/setup.md | Setup/admin metadata; future hosted coverage. |
| Improving the threat model | https://developers.openai.com/codex/security/threat-model.md | Guidance artifact signal; no parser change. |
| Agent approvals & security | https://developers.openai.com/codex/agent-approvals-security.md | High ROI: approval/sandbox typed facts. |
| Cyber Safety | https://developers.openai.com/codex/concepts/cyber-safety.md | Capture reroute/model notices if exposed. |
| Sandbox | https://developers.openai.com/codex/concepts/sandboxing.md | High ROI: sandbox/network facts. |
| Configuration Reference | https://developers.openai.com/codex/config-reference.md | High ROI: active config facts. |
| Advanced Configuration | https://developers.openai.com/codex/config-advanced.md | High ROI: OTel events and config facts. |
| Authentication | https://developers.openai.com/codex/auth.md | Auth/cost provenance. |
| Config basics | https://developers.openai.com/codex/config-basic.md | Active config facts. |
| Codex Models | https://developers.openai.com/codex/models.md | Model/effort/cost provenance. |
| Sample Configuration | https://developers.openai.com/codex/config-sample.md | Config coverage checklist. |
| Command line options | https://developers.openai.com/codex/cli/reference.md | Surface/flag context; CLI mode labels. |
| Agent internet access | https://developers.openai.com/codex/cloud/internet-access.md | Network/web-search context. |
| Automations | https://developers.openai.com/codex/app/automations.md | Hosted/app task coverage. |
| Cloud environments | https://developers.openai.com/codex/cloud/environments.md | Hosted environment metadata. |
| Codex app commands | https://developers.openai.com/codex/app/commands.md | App/web surface labels. |
| Codex app features | https://developers.openai.com/codex/app/features.md | App/web surface labels. |
| Codex app settings | https://developers.openai.com/codex/app/settings.md | App/web config context. |
| Codex Chrome extension | https://developers.openai.com/codex/app/chrome-extension.md | Browser/Chrome artifact signals. |
| Codex CLI features | https://developers.openai.com/codex/cli/features.md | CLI surface labels. |
| Codex IDE extension commands | https://developers.openai.com/codex/ide/commands.md | IDE surface labels. |
| Codex IDE extension features | https://developers.openai.com/codex/ide/features.md | IDE surface labels. |
| Codex IDE extension settings | https://developers.openai.com/codex/ide/settings.md | IDE config context. |
| Codex IDE extension slash commands | https://developers.openai.com/codex/ide/slash-commands.md | Slash-command intent metadata if exposed. |
| Computer Use | https://developers.openai.com/codex/app/computer-use.md | Computer-use tool/artifact signals. |
| In-app browser | https://developers.openai.com/codex/app/browser.md | Browser tool/artifact signals. |
| Local environments | https://developers.openai.com/codex/app/local-environments.md | Local/remote environment labels. |
| Review | https://developers.openai.com/codex/app/review.md | Review task outcome/hosted coverage. |
| Slash commands in Codex CLI | https://developers.openai.com/codex/cli/slash-commands.md | Slash-command intent metadata if exposed. |
| Troubleshooting | https://developers.openai.com/codex/app/troubleshooting.md | Failure categories; no parser change. |
| Windows | https://developers.openai.com/codex/app/windows.md | Platform label. |
| Worktrees | https://developers.openai.com/codex/app/worktrees.md | Worktree/session isolation metadata. |
| Appshots | https://developers.openai.com/codex/appshots.md | Artifact signal. |
| Codex app | https://developers.openai.com/codex/app.md | Surface label. |
| Codex CLI | https://developers.openai.com/codex/cli.md | Surface label. |
| Codex IDE extension | https://developers.openai.com/codex/ide.md | Surface label. |
| Codex web | https://developers.openai.com/codex/cloud.md | Hosted/cloud coverage. |
| Agent Skills | https://developers.openai.com/codex/skills.md | Skill loading/invocation visibility. |
| Codex code review in GitHub | https://developers.openai.com/codex/integrations/github.md | Hosted review ingestion gap. |
| Custom instructions with AGENTS.md | https://developers.openai.com/codex/guides/agents-md.md | Instruction load/truncation visibility. |
| Custom Prompts | https://developers.openai.com/codex/custom-prompts.md | Prompt artifact visibility. |
| Customization | https://developers.openai.com/codex/concepts/customization.md | Guidance/tooling context. |
| Model Context Protocol | https://developers.openai.com/codex/mcp.md | MCP server/tool allowlist context. |
| Rules | https://developers.openai.com/codex/rules.md | Rule artifact visibility. |
| Use Codex in Linear | https://developers.openai.com/codex/integrations/linear.md | Hosted integration coverage. |
| Use Codex in Slack | https://developers.openai.com/codex/integrations/slack.md | Hosted integration coverage. |
| Codex App Server | https://developers.openai.com/codex/app-server.md | Programmatic thread/event ingestion opportunity. |
| Codex GitHub Action | https://developers.openai.com/codex/github-action.md | CI/noninteractive surface coverage. |
| Codex SDK | https://developers.openai.com/codex/sdk.md | SDK surface coverage. |
| Non-interactive mode | https://developers.openai.com/codex/noninteractive.md | `codex exec`/automation surface labels. |
| Use Codex with the Agents SDK | https://developers.openai.com/codex/guides/agents-sdk.md | External-agent provenance. |
| Environment variables | https://developers.openai.com/codex/environment-variables.md | Redacted env/config provenance. |
| Access tokens | https://developers.openai.com/codex/enterprise/access-tokens.md | Automation auth provenance. |
| Admin Setup | https://developers.openai.com/codex/enterprise/admin-setup.md | Managed/team config context. |
| Auto-review | https://developers.openai.com/codex/concepts/sandboxing/auto-review.md | Approval reviewer/decision analytics. |
| Governance | https://developers.openai.com/codex/enterprise/governance.md | Compliance/Analytics API ingestion path. |
| Managed configuration | https://developers.openai.com/codex/enterprise/managed-configuration.md | Managed policy explanation fields. |
| Subagents | https://developers.openai.com/codex/concepts/subagents.md | Subagent lifecycle/model/effort analytics. |
| Build plugins | https://developers.openai.com/codex/plugins/build.md | Plugin-bundled hooks/MCP/skills visibility. |
| Chronicle | https://developers.openai.com/codex/memories/chronicle.md | Memory/Chronicle context. |
| Codex Security | https://developers.openai.com/codex/security/index.md | Security task surface; future hosted coverage. |
| Glossary | https://developers.openai.com/codex/glossary.md | Terminology only. |
| Hooks | https://developers.openai.com/codex/hooks.md | Hook fire/trust/source analytics. |
| Import to Codex | https://developers.openai.com/codex/import.md | Migration/import provenance. |
| Memories | https://developers.openai.com/codex/memories.md | Memory context. |
| Open Source | https://developers.openai.com/codex/open-source.md | Source-reference only. |
| Permissions | https://developers.openai.com/codex/permissions.md | Permission-profile/network facts. |
| Plugins | https://developers.openai.com/codex/plugins.md | Plugin activation/source visibility. |
| Remote connections | https://developers.openai.com/codex/remote-connections.md | Remote-host surface/environment labels. |
| Sites | https://developers.openai.com/codex/sites.md | Hosted site artifact signals. |
| Subagents | https://developers.openai.com/codex/subagents.md | Subagent role config and lifecycle analytics. |
| Use Codex with Amazon Bedrock | https://developers.openai.com/codex/amazon-bedrock.md | Provider/cost provenance. |
| Windows | https://developers.openai.com/codex/windows.md | Platform label. |
