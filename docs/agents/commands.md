# Commands reference

Read the section relevant to the current task. Code paths and commands are relative to the repository root. Use the installed CLI help and current source registry for exact command availability.

## Workflow extraction commands

### Scoped ingest

`ax ingest here [--since=Nd] [--stages=<list>]` - scope ingest to the git repo at `$PWD`. Claude transcripts filtered to the matching `~/.claude/projects/<slug>/` dir; git history restricted to this repo; Codex/Pi/OpenCode/Cursor skipped (no cwd filter yet). `--stages=` overrides the default stage set (uses StageRegistry).

### Session queries

`ax sessions here [--days=N]` - pwd-scoped sessions, default 14d.
`ax sessions around <date> [--days=N] [--project=PATH]` - date window, default ±3d.
`ax sessions near <sha>` - predecessor→commit window (adaptive); falls back to ±3d for orphan commits.
`ax sessions show <id> [--expand=<uuid>|--all] [--by-role] [--turns[=full]] [--json]` - drill into one session; `--turns` adds normalized cross-harness excerpts and `--turns=full` returns full Turn text.
`ax sessions churn [--here|--project=PATH] [--source=S] [--since=N]` - verification churn by session/source: landed vs edit vs repair LOC, failed checks, episodes (failure opens, same-family pass closes, 30min expiry). Default 30d window. MCP: `sessions_churn` (explicit `project` path, no `--here`).

### Cross-source recall

`ax recall <q> [--sources=turn,commit,skill] [--scope=here|all]` - full-text search across turns, commits, and skills. `--scope` auto-detects to current repo when run inside a git tree.

### Skills classification

`ax skills classify [<skill>...]` - bulk-emit `.ax/tasks/classify-*.md` briefs for unclassified skills with ≥3 invocations.
`ax skills tag <skill> <role> [--confidence=N] [--rationale="..."] [--remove]` - one-shot role override.
`ax skills lint [--task-dir=<path>] [--dry-run]` - apply filled classify briefs to `plays_role` edges.
`ax skills bloat [--budget=N] [--limit=N] [--json]` - installed skills whose body exceeds a token budget (est ~4 B/token from the stored `skill.bytes` column; no file reads), sorted by size with all-time invocations so bloated-and-used skills surface first. Default budget 2000 tok. Deref-free two-statement join (`apps/axctl/src/queries/skill-bloat.ts`), sibling of `fetchSkillHygiene`. SkillOpt-informed: self-tuned skills converge to ~300-2,000 tokens; length is not effort.
`ax skills loaded [--limit=N] [--json]` - skills auto-loaded via a subagent's `skills:` frontmatter (activated with NO Skill-tool call, so absent from `invoked`-based usage views), ranked by activation count. Reads the `loaded` edge written by the `loaded-skills` ingest stage (`apps/axctl/src/ingest/derive-loaded-skills.ts`), kept SEPARATE from `invoked` so usage analytics stay clean. A skill reading `used=0` in `bloat` may be loaded heavily (e.g. design-curator's skills).
`ax skills weighted [--window=Nd] [--limit=N]` - usage × role-weight ranking; enters doctor mode when many skills are unclassified.
`ax skills by-role <role>` - list skills tagged with a given role.
`ax skills roles <skill>` - list roles for a skill.

**OpenCode skills (#746).** OpenCode discovers skills from the shared
`~/.claude/skills` + `~/.agents/skills` dirs AND its own config dir
(`$XDG_CONFIG_HOME/opencode/{skill,skills}/**/SKILL.md`, plus project
`.opencode/`), so an OpenCode-only user's catalog lived somewhere ax never
looked - `defaultSkillDirs()` (`packages/lib/src/paths.ts`) now covers it.
Activation is a tool call: OpenCode's `skill` tool takes `{name}` and loading IS
the invocation. The parser writes TWO rows for it - the synthetic
`opencode:skill` tool row (as for every tool) and a real invocation against the
CATALOG skill, name-resolved via `resolveSkillName` against the on-disk catalog.
That second row is the one usage views can see: `ax skills weighted` excludes
skills with `dir_path = "(synthetic)"`, which is why an OpenCode-only user read
"(no skill invocations found)" despite steady skill use. Catalog rows are
written create-if-missing (`skillUpsert: "if_missing"` ->
`INSERT ... ON CONFLICT DO NOTHING`); a plain `write.put` (INSERT OR REPLACE) would stamp a
real skill with `dir_path = "(opencode)"` and hide it from those same views.

### Role registry

`ax roles` - list known role labels.

### Cost analytics

`ax cost models [--days=N]` - per-model rollup: sessions, prompt/completion/cache tokens, estimated cost USD (default 14d).
`ax cost sessions [--days=N] [--model=<name>] [--limit=N]` - top sessions by cost with id, project, model, started_at (default 14d/20 rows).
`ax cost split [--days=N]` - origin (main vs subagent) × model matrix with cost and share-of-total; totals row. Subagent origin = any `*-subagent` source (`claude-subagent` + `codex-subagent`). MCP: `cost_models`, `cost_split`.
`ax cost routability [--days=N] [--min-run=1] [--json]` - main-thread routability lens: of main-agent spend, how much sat in routable class-runs (gather, mechanical-impl/niche-research) vs genuine judgment, with est savings repriced one tier down. **Claude AND Codex** are classified + repriced SEPARATELY (output is split per-provider with a combined total): Claude routables drop to haiku/sonnet, Codex to gpt-5-nano/gpt-5-mini (same-vendor; cross-provider repricing is nonsense). Codex subagent cost is excluded from codex-main via the `codex-subagent` source (see #553). Deterministic - turn-level classification from tool composition + `JUDGMENT_GUARD_RE` text guard (the `thinking_tokens` signal is dead - 0 on ~97% of turns - so it's dropped; `--min-run` groups consecutive same-class turns, default 1). Codex tools don't map 1:1 to Claude's Read/Edit/Write - `codexToolClass` disambiguates the overloaded `exec_command` via `command_norm` (read-like rg/cat/git diff vs write/build sed/git add/bun test; ambiguous norms like bare `sed` stay on main, conservative). Codex turns are PER-EVENT so cost is fragmented across `tool_call`/`function_call_output`/`reasoning`/`assistant` rows; `buildSpans` role-kinds them (work/boundary/carry/skip) and folds tool-output cost onto the action that produced it. Other providers (opencode/cursor/pi) are not yet classified and contribute $0. MCP: `cost_routability`. Spec: docs/superpowers/specs/2026-06-15-cost-routability-lens-design.md.
`ax cost attribution [--days=N] [--limit=N] [--json]` - cost by NATIVE harness attribution (#867). Claude Code (since ~2026-05) stamps `attributionSkill`/`attributionAgent` on each billing event plus `diagnostics.cache_miss_reason` (an OBJECT - `.type` is stored) and `api_error_status` (unobserved locally; stored as text). The parser lands them as 4 nullable columns on `turn_token_usage` (claude sources only; null on other providers and on pre-cutover history until `ax ingest --reparse=claude` backfills). Rollups per skill + per agent (cost/tokens/turns/sessions), cache-miss + api-error mixes, and a coverage line so a mostly-null window reads as "data not there yet", not "cheap". Ground truth vs the `invoked`-edge inference - divergence is a signal. Query: `apps/axctl/src/queries/attribution-cost.ts`. MCP: `cost_attribution`.
`ax cost cache [--days=N] [--limit=N] [--json]` - cache-bust cost attribution (#868). Reads the `cache_bust_event` ledger, derived by the **cache-bust SQL model** (`apps/axctl/src/ingest/models/cache-bust-event.sql`, stage key `cache-bust`, rides the #888 runner): one row per `turn_token_usage` row carrying a `cache_miss_reason_type` (id == ttu.id, incremental by the since-window, version-marked cutover). Each bust carries TWO independent prices - `bust_cost_usd` (the ingest pricer's `estimated_cache_creation_cost_usd`) and `corroborated_cost_usd` (flat-rate `tokens × agent_model.cache_creation_per_million_usd`, deliberately no 200k tier / fast multiplier) - so the planned proposal-minting corroboration guard (±25%) never compares the pricer with itself. Output: busts by cause, top offenders by native skill/agent attribution, claude-only coverage line, corroboration verdict, and a trimming ~$N/week estimate. Query: `apps/axctl/src/queries/cache-bust.ts`. MCP: `cost_cache`.

**Slice B: proposal minting (#868).** The `proposals` ingest stage
(`apps/axctl/src/ingest/derive-proposals.ts`) auto-mints top cache-busting
offenders (native `attribution_skill`/`attribution_agent` from
`cache_bust_event`) as guidance-form proposals, `section='cache-lens'` (same
discriminator pattern as directives/workflows) - triaged via `ax improve list`
/ `accept` like any other proposal. Mint is NOT apply: no behavior changes, only
a shortlist row. FOUR guards, all required: (1) corroboration - the ledger's two
independent prices agree within ±25% over the offender's comparable busts (zero
comparable busts never mints); (2) recurrence - busts on >= 2 distinct UTC days
(proxy for >= 2 ingest windows; the ledger carries no run id); (3) materiality -
normalized weekly cost >= $5; (4) cap - at most 3 OPEN cache-lens proposals at a
time (existing + newly minted this run), highest-weekly-cost first, rest
skipped. Candidates come from `fetchCacheLensCandidates`
(`apps/axctl/src/queries/cache-bust.ts`), the minting-side sibling of
`fetchCacheBustCost`; the stage runs `cache_bust_event`-dependent (declared dep
`"cache-bust"`) since candidates read THIS run's live writes, not the published
snapshot.
`ax cost images [--days=N] [--limit=N] [--json]` - image-read context lens: per-session bytes of image tool outputs (`content_type:binary` via the `has_content` edge), split main-thread vs subagent. Surfaces screenshots that persist in the main context window and re-bill across every later turn - the cue to route visual judgment to a subagent (the `ln`/efficient-dispatch "isolate heavy context" pattern). Deref-free over `has_content` + `spawned` (`apps/axctl/src/queries/image-context.ts`); est tokens is a bytes/4 proxy (image vision billing differs).

### Telemetry-enriched insights

Existing behavior insights traverse the `telemetry_of` edge to attach
OTLP-sourced cost/latency (shared helper `apps/axctl/src/queries/telemetry-rollup.ts`,
batched + deref-free): `ax sessions churn` rows gain `otlp_cost_usd`/`otlp_tokens`
(cost per episode); `fragility_cascade` edges gain `downstream_cost_usd`; the
`ax insights friction` view gains per-row OTLP cost; `ax skills weighted` gains
`median_recovery_ms` (recovery latency from `otel_log_event.duration_ms`).
OTLP-sourced, kept SEPARATE from transcript `session_token_usage` cost (no
double-count); columns/fields are null when a session has no telemetry. Lights
up as OTLP data accumulates. Spec:
docs/superpowers/specs/2026-06-15-telemetry-insight-enrichment-design.md.

### Plan quota

`ax quota [--json|--statusline|--swiftbar] [--max-age=N] [--fresh]` - live Claude
plan usage (5h/7d windows) from the undocumented `api.anthropic.com/api/oauth/usage`
endpoint, claude-meter style. Reads the Claude Code OAuth token (macOS Keychain
`Claude Code-credentials`, fallback `~/.claude/.credentials.json`); never refreshes
it. Responses cached at `~/.ax/quota-cache.json` (TTL `--max-age`, default 60s) so
statusline/menubar callers can poll freely; fetch failures degrade to the stale
cache. `--statusline` is one plain line for the Claude Code `statusLine` command;
`--swiftbar` emits a SwiftBar/xbar plugin body (installable plugin:
`scripts/swiftbar/ax-quota.2m.sh`). Module: `apps/axctl/src/quota/` (QuotaEnv seam,
Live/Test layers). No DB (runtime "none").

### Dojo

`ax dojo agenda [--json] [--spar] [--budget=N] [--until=HH:MM] [--force] [--days=N]` -
training agenda for the ax:dojo skill loop (burn surplus plan quota on
self-improvement). Composes a budget envelope from the quota module (binding
window remaining minus 15% reserve, deadline = earliest window reset) with a
derived, self-clearing item list: pending verdicts, unfilled .ax/tasks briefs,
judgment-flagged routing backtests, proposal minting (when open pool < 3),
churn-hotspot experiments, opt-in spar (needs --spar AND >=30% spendable),
explore fallback. Items vanish once the underlying system records the work
(verdict locked / brief consumed / proposal created). State dirs:
`~/.ax/dojo/outbox/` (upstream issue drafts, publish on review) and
`~/.ax/dojo/reports/<date>.md`. Module: `apps/axctl/src/dojo/`. Spec:
docs/superpowers/specs/2026-06-13-ax-dojo-design.md.
`ax dojo report [--since=<iso>] [--notes-file=<path>]` writes the morning-report
for a completed run; `ax dojo draft [--title=...] [--kind=bug|improvement]`
stages an upstream finding to `~/.ax/dojo/outbox/` (never publishes);
`ax dojo outbox` inspects staged drafts. `ax dojo spar-plan <sha>` freezes a landed task's baseline (prompt + cost/turns/churn) and emits a brief with the worktree pin command + a delta slot; the agent runs the variant with ONE change in that worktree; `ax dojo spar-score <id>` scores variant vs baseline into a receipt (`~/.ax/dojo/spar/`). Hybrid: CLI scaffolds, agent re-runs. **Spar exclusion**: spar-score stamps the variant session `labels=["spar"]` so it is excluded from behavioral analytics (`ax skills weighted`, `ax thinking`); it stays in cost analytics.
`ax dojo spar-plan --skill <name> [--session <id>|--sha <sha>]` plans a skill-EDIT spar: snapshots `~/.claude/skills/<name>/SKILL.md`, auto-picks the most recent main session that invoked or loaded the skill (`--session`/`--sha` override), and emits a two-arm brief. Arm A runs the task with the original skill; arm B runs the SAME task with the EDITED skill. The edited skill must be written to `~/.ax/dojo/spar/<id>.skill.edited.md` - the swap-in command in the brief reads from that file (with a loud guard if it is absent) and copies it over `SKILL.md`; the operator composes the edit in the brief's "Edited skill" draft block and saves it to that path before running arm B. Isolation is a global swap - edit `~/.claude/skills/<name>/SKILL.md`, run, restore from snapshot - because personal>project skill precedence makes worktree-local overrides ineffective and `CLAUDE_CONFIG_DIR` is unreliable. Runs are serialized; don't run other Claude sessions mid-spar. `ax dojo spar-score <id>` detects skill briefs (`isSkillSparBrief`) and scores arm B (edited) vs arm A (original) on cost/turns/repair/episodes/landed, writing the receipt to `~/.ax/dojo/spar/<id>-report.md`. Two fresh runs by design (quota-spending); captures cost/efficiency not output quality (v1); no schema change. Module: `apps/axctl/src/dojo/skill-spar.ts`. Spec: `docs/superpowers/specs/2026-06-16-spar-for-skills-design.md`.

### Profile

`ax profile show [--window=N] [--no-cost] [--json]` - render your local ax
profile (ProfileV1: stats + rig + taste patterns) from the graph.
`ax profile publish [--window=N] [--no-cost] [--if-stale=H] [--yes] [--skip-registration]` -
publish to a public gist (create once, PATCH in place). First run: consent
prompt showing the exact JSON, then fork + community/users/<login>.json
registration PR into Necmttn/ax (git-data API, no local clone). The watcher
runs `--if-stale=2` after ingest - silent no-op until first consent.
`--no-cost` is sticky across republishes; `ax profile unpublish` (delete
gist + local state) resets it. State: `~/.ax/profile-publish.json`. Spec:
docs/superpowers/specs/2026-06-12-ax-profiles-design.md; site routes land
in plan 4.
`ax profile widget [--window=N] [--if-stale=H] [--yes]` - consent-gated GitHub
profile README widget. First run previews the exact marker-delimited block and
commits it to `username/username` via `gh`; re-runs replace only
`<!--START_SECTION:ax-->...<!--END_SECTION:ax-->`. The watcher runs
`--if-stale=2` after ingest and silently no-ops until first consent. State:
`~/.ax/profile-widget.json`.

`ax profile interview [--force]` - emit `.ax/tasks/profile-interview-<date>.md`, a
brief for an agent to interview you (draft-then-confirm, grounded in your rig) for
the user-authored profile layer: secret-weapon setup, per-skill summaries, a
free-form taste line, and corroborated wins. `ax profile interview submit`
[--file] validates `{ v, authored_at, setup?, skills?, taste?, wins? }` JSON
(stdin/--file) against an Effect schema and writes `~/.ax/profile-highlights.json`;
`buildProfile` folds it in as the optional `highlights` block (separate from mined
`taste.patterns`), and the site renders both inside the Taste section ("in their
words"). Persists across republishes; re-run to refresh. Module:
`apps/axctl/src/profile/{highlights,interview-brief}.ts`. Spec:
docs/superpowers/specs/2026-06-17-profile-interview-design.md.

Community rails: `community/users/<login>.json` registrations are validated
(schema + author==filename, `scripts/validate-community-users.ts`) and
auto-merged by `community-users.yml` (pull_request_target; PR head is data
only, never executed); `community-nightly.yml` compiles registered gists
into `community/{leaderboard,skill-stats,hook-stats,state/<year>}.json`
(`scripts/compile-community.ts`, ETag-cached, absurd rows dropped). Compiled
files are generated - never hand-edit.

Site: `/u/<login>` renders a registered user's gist profile live;
`/leaders` renders compiled boards + trending skills (empty-state until the
first nightly compile). Both client-fetch from raw.githubusercontent / gist
raw; validation in `@ax/lib/shared/community` (manual - no Effect imports, so
the site can consume it without bundling Effect).

### Thinking analytics

`ax thinking [--days=N] [--json]` - reasoning-spend rollup. Claude: per-turn `thinking_blocks`/`thinking_tokens` on `turn` - transcripts strip thinking text (empty `thinking` + signature only), but thinking-only assistant events carry their own `usage.output_tokens`, which IS the thinking spend (mixed turns report 0 → lower bound). Effort levels on `session.reasoning_effort`: codex turn_context effort + claude `settings.json` `effortLevel` (no per-session field exists - stamped only on sessions active within 30min of ingest, history never backstamped; `apps/axctl/src/ingest/claude-effort.ts`). Codex also gets `reasoning_output_tokens` on `session_token_usage`/`turn_token_usage`. Fields populate at ingest - pre-existing sessions read zero until their files are re-ingested. Module: `apps/axctl/src/queries/thinking-analytics.ts`.

### Dispatch routing

`ax dispatches [--days=N] [--limit=N]` - subagent dispatch table sorted by child cost (default 14d/30 rows). Shows ts, agent_type, description, dispatch_model ("inherit" when no explicit model), child_model, child_cost_usd. Summary: count, % inherit, total subagent cost. MCP: `dispatches`. Routed dispatches whose child ran legs on another model are marked `!` with a dropped-cost footer - the harness drops the Agent `model` override on SendMessage/compact continuations; per-model legs come from `turn_token_usage` (`child_legs`/`model_dropped`/`dropped_cost_usd` in `--json`).
`ax dispatches --candidates [--days=N]` - inherit + expensive (fable/opus) + routing-class match filter. Shows suggested model + est savings per dispatch. Footer: total est savings, top 3 classes by savings.
`ax dispatches --economy [--days=N]` - effectiveness lens: of inherit dispatches matching a route-down class, how many ran cheap (sonnet/haiku) vs expensive (fable/opus)? Overspend cost + est savings by class + count of route-dispatch Advise hook fires (unlinked - advice→outcome attribution deferred). Use --candidates for the per-dispatch view.
`ax dispatches --advice [--days=N] [--limit=N] [--json]` - route advice → dispatch outcome (closes the --economy "unlinked" gap). PreToolUse[Agent] hooks can only ADVISE (CC bugs #39814/#40580 exempt the Agent tool from block/updatedInput), and CC never writes the injected `additionalContext` to the transcript - so the advice is invisible to ax. `~/.ax/hooks/advise-tap.ts` wraps the route hook and persists each fire (keyed by the `session_id` CC hands the hook on stdin) to `~/.ax/hooks/advise-log.jsonl`. The `advice` ingest stage loads that ledger (since-aware, idempotent, never truncated) into the `advice` table; `fetchAdviceLedger` joins each advise to its `spawned` dispatch (same parent session + description, nearest ts) and judges follow-through (did the child run the suggested cheaper tier, or any non-frontier = honored-in-spirit). Reports advised/matched/followed/notFollowed/unmatched + follow-through %. **Dark until the tap accumulates rows** (new sessions only). Modules: `apps/axctl/src/advice/{model,advice-stage}.ts`, `apps/axctl/src/queries/advice-ledger.ts`. MCP: `dispatches_advice`.
`ax routing compile [--out=PATH]` - merge-preserving regenerate of `~/.ax/hooks/routing-table.json` (defaults refresh, `origin: user` classes survive; refuses to overwrite a corrupt file). `ax dispatches compile-routing` is an alias.
`ax routing tune [--days=N] [--dry-run] [--emit-brief] [--apply=id,...] [--out=PATH]` - mine unmatched expensive inherit dispatches for new routing classes (two-token prefix clustering, ≥3 members, suggests sonnet). Auto-applies non-judgment proposals to `~/.ax/hooks/routing-table.json` as `origin: user`; judgment-flagged ones (review/design/plan/audit/...) only ship via `--emit-brief` → `.ax/tasks/routing-tune-<date>.md` → agent backtest → `--apply=ids` (carry the brief's `--days` window).
`ax routing show` - effective table with class origins.
`ax routing impact begin --arm=off|on [--label]` / `end` / `report [--share] [--json]` -
forward A/B receipt for the routing loop (#575). Captures an `ax quota` snapshot at
the start/end of a routing-off work block and a routing-on block (state:
`~/.ax/routing-impact.json`), then `report` diffs **5h plan-window utilization
consumed per unit work** off vs on - the "1.Nx more work per $200 window" proof a
fixed-plan user actually feels (you don't pay per token; the window is the budget).
Token-equiv $ + assistant-turns (work proxy) ride along; inherit-rate-in-window is a
deferred enrichment. Honest constraints: quota is live-only (no historical timeline,
hence forward capture); window RESETS mid-block are detected (`resets_at` change or
utilization drop) and the delta omitted; matched work across blocks is the operator's
responsibility. route-dispatch is advisory, so the real A/B variable is routing
PRACTICE (hook nudge + explicit `model:`), not "hook on/off". Pure compute +
state in `apps/axctl/src/routing-impact/` (DB-free, exhaustively tested); CLI in
`cli/commands/ax-routing-impact.ts`. `report --share` appends the ax plug.
The routing-table file is now the source of truth for BOTH the route-dispatch hook and `ax dispatches --candidates` (unify done); `ROUTING_CLASSES` remains the shipped default seed. The committed `/routing-tune` workflow stays the dev-side tool for tuning the defaults themselves.

### Directive mining

`ax directives mine [--days=N] [--emit-brief] [--json]` - rank candidate directive turns by n-gram lift (default 90d). Without `--emit-brief` prints a scored table; with it, writes `.ax/tasks/directives-<date>.md` for agent review. Rides the existing improve pipeline: accepted proposals land via `ax improve accept <id>`.
`ax directives list [--status=open|all] [--json]` - tracked directive proposals (section="directives"), sorted by recurrence. Discriminated from other guidance proposals by `guidance_proposal.section = 'directives'` (set at ingest, no new schema field).
`ax directives ngrams [--limit=N] [--json]` - the learned per-user lift table (`directive_ngram` rows sorted by lift desc; lift = outcome-rate / base-rate). Populated at ingest; re-run `ax ingest` to refresh. MCP: `directives_list`.
`ax directives workflows [--emit-brief] [--json]` - mine recurring skill-arc workflows from session history (fixed 12-week window). Finds ordered sequences of skills (length 3–6) that recur across ≥ 3 distinct sessions (gapped, maximal arcs only, top 50 by support). `--emit-brief` writes `.ax/tasks/workflows-<date>.md` for agent review; without it prints a ranked arc table.

### Retro → proposal loop (#742)

A retro's prose is NOT triageable - only rows in `proposal` reach
`ax improve list`. Two paths write them, and neither reads free text:

1. `derive-retro-proposals` (an `ax ingest` stage, **not** run by
   `ax derive-signals`) clusters the MACHINE-emitted shapes in `retro.failed`
   (`<Tool> failed ×<N>`, correction counts, friction kinds) across ≥2 sessions.
   The `next` field is never mined by anything.
2. **A reviewer files them explicitly**: `ax retro emit --from-file` accepts
   `proposals: [<ax improve propose payload>]` (same `ProposeInputSchema`,
   decoded strictly - a malformed entry fails the emit rather than dropping a
   finding), writes each through `runPropose`, and writes a
   `cites_evidence` edge row (`proposal -> retro`) so triage can trace it back
   to the review.
   Emit then runs the derivation inline for that session, and when `failed`/
   `next` carry findings with nothing filed it says the loop is open.

Careless-reading trap: `derive-signals` reports `proposedSkillEdges` -
`turn->proposed->skill` edges (a skill a turn NAMED but did not invoke). It was
called `proposed`, which read as "improve proposals" and made a healthy run look
like a broken write path.


## Recommend + apply guidance to your own agent files

`axctl improve recommend / accept / lint / show` ship the v0 grounded-files
loop. `accept` emits a `.ax/tasks/<id>.md` brief; act on it like any other
task file, then run `axctl improve lint` to reconcile.


## MCP server

`ax mcp` runs a stdio MCP server exposing ax's **read-only** queries as tools
(`recall`, `sessions_around`, `session_show`, `skills_weighted`, `skills_by_role`,
`skills_roles`, `roles`, `improve_recommend`, `improve_show`, `improve_list`,
`session_metrics`, `sessions_churn`, `signal_show`, `cost_models`, `cost_split`, `cost_images`,
`cost_routability`, `cost_attribution`, `cost_cache`, `otel`, `runs_evidence`, `dispatches`, `dispatches_advice`, `dojo_agenda`, `directives_list`) so an agent can query the graph in-context.
Works from source AND from the compiled binary - DuckDB is a native dep, but
`libduckdb` is embedded at build time, so a `tools/list` handshake against
`dist/axctl mcp` returns the current tool registry. Mutating
ops + `sessions_here`/`near` (need a git-resolved repo key) are intentionally not
exposed; `sessions_churn` takes an explicit `project` path instead of `--here`.

Each tool declares which stores it opens, via
`McpRuntimeKind = "cache" | "judgment" | "cache-judgment" | "full"`
(`apps/axctl/src/mcp/runtime.ts`) - the MCP-side sibling of a command's
`RuntimeManifest`. Declare the narrowest kind that works: the pool builds only
what the roster asks for, so an over-broad `"full"` opens the sidecar for a
reader that never touches a decision.
Server: `apps/axctl/src/mcp/server.ts`; registry: `apps/axctl/src/mcp/tools.ts`.

