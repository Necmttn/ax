/**
 * Typed CLI reference data for /docs/cli-reference.
 *
 * Authoritative, hand-curated mirror of the real `ax` CLI surface
 * (apps/axctl/src/cli/commands/*). One entry per current top-level
 * subcommand, grouped by job. A freshness lint
 * (scripts/check-site-cli-reference.ts + the bun:test beside this file)
 * diffs `COMMAND_NAMES` below against the actual command modules so a new
 * subcommand can't ship undocumented.
 *
 * Always "ax" in visitor-facing copy, never "axctl".
 */

/** A single flag worth calling out on the command card. */
export interface CliFlag {
  readonly flag: string;
  readonly desc: string;
}

/** One documented top-level command (may have sub-verbs folded into `sub`). */
export interface CliCommand {
  /** Top-level command name as the user types it after `ax`. */
  readonly name: string;
  /** Sub-verbs, e.g. ["here", "around", "near"], for the index + detail. */
  readonly sub?: readonly string[];
  /** One-line job statement. */
  readonly job: string;
  /** Canonical signature, e.g. "ax sessions here [--days=N] [--limit=N]". */
  readonly signature: string;
  /** 2-3 key flags surfaced on the card. */
  readonly flags: readonly CliFlag[];
  /** ONE realistic output receipt (plain text, no personal paths). */
  readonly receipt: string;
  /** Deeper flag / sub-verb notes, shown behind a disclosure. */
  readonly detail?: readonly string[];
}

/** A job-grouped section with a mono $-eyebrow. */
export interface CliGroup {
  /** Mono $-eyebrow, e.g. "$ see where the money goes". */
  readonly eyebrow: string;
  /** Short human heading. */
  readonly title: string;
  /** One-line framing for the group. */
  readonly blurb: string;
  readonly commands: readonly CliCommand[];
}

export const CLI_GROUPS: readonly CliGroup[] = [
  {
    eyebrow: "$ mine your history",
    title: "Query the graph",
    blurb:
      "ax reads coding-agent sessions across six harnesses and turns them into a local graph. These commands read it back.",
    commands: [
      {
        name: "ingest",
        sub: ["here"],
        job: "Pull skills, transcripts, git history, and insight artifacts into the local graph.",
        signature: "ax ingest [--stages=a,b,c] [--since=N] [--dry-run] [--reset]",
        flags: [
          { flag: "--since=N", desc: "only the last N days of transcripts/commits" },
          { flag: "--dry-run", desc: "estimate the full backfill and exit (add --json)" },
          { flag: "--stages=a,b,c", desc: "run a custom subset; --derive-only runs the derive stages" },
        ],
        receipt: `$ ax ingest --since=1
claude    parsed 12 sessions, 318 turns
git       6 repos, 41 new commits
signals   derive complete  (friction 4, recovery 9)
ingest: ok`,
        detail: [
          "ax ingest here scopes the run to the git repo at $PWD: the Claude stage is restricted to the matching ~/.claude/projects/<slug>/ transcript dir and git history to this repo path.",
          "Codex, Pi, OpenCode, and Cursor are skipped by ingest here by default (no cwd filter yet); pass --stages to override.",
          "--reset wipes the skill graph before a full re-ingest so it rebuilds clean.",
          "--progress=plain|pipeline|json|off controls the live progress renderer; a non-TTY is silent unless forced.",
        ],
      },
      {
        name: "sessions",
        sub: ["here", "around", "near", "show", "compare", "metrics", "churn"],
        job: "Windowed session queries: by repo, by date, by commit, plus side-by-side and churn views.",
        signature: "ax sessions here|around <date>|near <sha>|show <id>|compare <a> <b>|metrics|churn",
        flags: [
          { flag: "--days=N", desc: "window size (here defaults 14, around defaults ±3)" },
          { flag: "--here", desc: "scope metrics/churn to the current git repo" },
          { flag: "--turns[=full]", desc: "show normalized Turn excerpts or full text for one session" },
          { flag: "--json", desc: "machine output with a copy-paste `next:` follow-up envelope" },
        ],
        receipt: `$ ax sessions here --days=7
started_at                source            repo            turns  summary
------------------------------------------------------------------------------
2026-06-12T09:14:02.118Z  claude-code       acme-api          38   add retry/backoff to the uploader
2026-06-11T16:02:51.004Z  codex             acme-api          12   fix flaky integration test
(1 subagent session hidden - pass --include-subagents to show)`,
        detail: [
          "ax sessions here lists pwd-repo sessions (default 14d). Subagent sessions are hidden unless --include-subagents.",
          "ax sessions around <date> takes a YYYY-MM-DD or ISO8601 date and a ±N-day window (--days, default 3); --project filters by slug or absolute path.",
          "ax sessions near <sha> lists sessions overlapping a commit window (predecessor commit ts → this commit ts); falls back to ±3d for orphan commits.",
          "ax sessions show <id> renders one session's tool-call + subagent timeline plus a durability Metrics block; --turns adds normalized cross-harness excerpts (--turns=full returns full text), --expand=<uuid> or --all drills into subagents, and --by-role groups top skills.",
          "ax sessions compare <a> <b> [...] lines up 2+ runs on duration/tokens/cost/turns/errors and stars the winner per axis; --turns adds a per-turn appendix.",
          "ax sessions metrics lists graph-derived per-session metrics; --group-by=model|repo|source|week folds into rollups, --skill=<name> compares with/without the skill.",
          "ax sessions churn summarizes verification churn (edit/landed/repair LOC, failed checks, episodes); --since defaults 30d.",
        ],
      },
      {
        name: "recall",
        job: "Full-text search across turns, commits, and skills, auto-scoped to the current repo.",
        signature: "ax recall <query> [--sources=turn,commit,skill] [--scope=here|all]",
        flags: [
          { flag: "--sources=...", desc: "record types to search (default turn)" },
          { flag: "--scope=here|all", desc: "current repo (auto-detected) vs everything" },
          { flag: "--project=? / --skill=?", desc: "open an interactive picker" },
        ],
        receipt: `$ ax recall "retry backoff" --sources=turn,commit
turns
2 matches
2026-06-12  claude-code  assistant  acme-api  9b2c1f
  wrapped the upload in an exponential backoff retry loop

commits
1 match
2026-06-12  acme-api  4f1a8d20
  feat(upload): retry with backoff on 5xx`,
      },
    ],
  },
  {
    eyebrow: "$ see where the money goes",
    title: "Cost & routing",
    blurb:
      "Receipts on token spend, then a closed loop that routes mechanical subagent work to cheaper models and measures whether it worked.",
    commands: [
      {
        name: "cost",
        sub: ["models", "sessions", "split"],
        job: "Model and cost analytics: per-model rollups, top sessions, main-vs-subagent split.",
        signature: "ax cost models|sessions|split [--days=N] [--json]",
        flags: [
          { flag: "--days=N", desc: "window (default 14)" },
          { flag: "--model=<name>", desc: "filter cost sessions to one model" },
          { flag: "--limit=N", desc: "cap rows for cost sessions (default 20)" },
        ],
        receipt: `$ ax cost models --days=14
model                  sessions     prompt  completion   cost
claude-opus-4               18    412,330      88,120  $42.17
claude-sonnet-4             54    980,114     201,447  $19.05

total: $61.22  (14 days)`,
        detail: [
          "ax cost models: per-model rollup of sessions, prompt/completion/cache tokens, and estimated cost USD.",
          "ax cost sessions: the most expensive sessions with id, project, model, started_at; --model and --limit narrow it.",
          "ax cost split: origin (main vs subagent) × model matrix with cost and share-of-total, plus a totals row.",
        ],
      },
      {
        name: "otel",
        job: "OTLP receiver health: is harness telemetry flowing, and is it being correlated to sessions?",
        signature: "ax otel [--days=N] [--json]",
        flags: [
          { flag: "--days=N", desc: "window for coverage + cost (default 14); signal freshness spans the full 30-day retention window" },
        ],
        receipt: `$ ax otel
signal                        rows    last
✓ claude/metric             16,700      2h
✓ codex/log              1,546,147      1h
  ✓ flowing (<6h)   ⚠ stale (<48h)   ✗ cold   · none

retained OTLP telemetry: rows are kept 30 days, then pruned

coverage: 153/279 top-level sessions have telemetry (54.8%)  [14d]
cost [14d]: otlp $2542.99 (claude cost metric)   ·   transcript $20674.40 (all sources)`,
        detail: [
          "Retention: OTLP rows (and the telemetry_of edges pointing at them) are retained 30 days, then pruned. Signal counts, OTLP coverage, and OTLP cost reflect that retained window. Transcript cost keeps its selected window. A --days value wider than 30 is flagged as incomplete for the pruned OTLP portion.",
          "Per (harness, signal): row count over the retained window + freshness reduced to a health verdict (✓ flowing <6h / ⚠ stale <48h / ✗ cold / · none).",
          "Coverage: share of windowed top-level sessions whose uuid matches an otel session_id (subagents excluded - OTLP is emitted at the top-level session). A live 0% means telemetry is arriving but its session id is not reaching the receiver.",
          "OTLP claude_code.cost.usage vs transcript cost over the window, as an independent cross-check (per-event log token sums are not surfaced - they double-count).",
        ],
      },
      {
        name: "runs",
        sub: ["evidence"],
        job: "Run evidence ledger (#578): for one session, how much evidence exists and how much is tool/verifier-backed vs an unverified model claim.",
        signature: "ax runs evidence <session> [--json]",
        flags: [
          { flag: "<session>", desc: "bare uuid or session:<uuid>" },
          { flag: "--json", desc: "emit the result plus a {next} Studio deeplink" },
        ],
        receipt: `$ ax runs evidence 9f3c…
run evidence: session 9f3c…  [53 events]
  by kind:     tool_observation 42 · verification 8 · task_state 2 · boundary 1
  by backing:  tool_backed 44 · verifier_backed 8 · derived 1
               (model_claim 0 - unverified model claims are not mined yet)`,
        detail: [
          "Normalizes the graph's tool_call / command_outcome / compaction / plan_snapshot rows into a queryable ledger of what a run actually did.",
          "backing is the model-claim-vs-evidence lens: tool_backed / verifier_backed / derived are structurally grounded; model_claim is shown even at 0 so the gap is explicit.",
          "Covered kinds: tool_observation, verification, boundary, task_state. objective/claim/policy_decision/artifact_ref/repo_state/derived_summary + refs are not yet derived.",
        ],
      },
      {
        name: "segment",
        sub: ["export", "import"],
        job: "Move session-scoped event rows between ax stores as a plain NDJSON directory - export on one machine, import on another.",
        signature: "ax segment export --sessions=<ids>|--since=Nd --out=<dir>",
        flags: [
          { flag: "--sessions=<ids>", desc: "explicit session ids (spawned subagent descendants included)" },
          { flag: "--since=Nd", desc: "or: every session started in the last N days" },
          { flag: "--out=<dir>", desc: "target directory (one <table>.ndjson per table + manifest.json)" },
          { flag: "--yes", desc: "import only: accept a segment exported under a different schema (ddl_hash mismatch)" },
        ],
        receipt: `$ ax segment export --sessions=9f3c… --out=./seg
exported 2 session(s) to ./seg
  session: 2 row(s)
  turn: 214 row(s)
  tool_call: 96 row(s)
  source file hashes: 2`,
        detail: [
          "Event tables only: derived tables re-derive on the importing machine, catalogs never ride, and machine-local enrichment columns are stripped so an import cannot clobber local enrichment.",
          "Import validates per-file sha256, upserts with a column-intersection loader, writes content-hash watermark marks (the next ingest skips the original transcript files), then re-derives over a wide window.",
          "A segment contains raw turn text and tool I/O - it is a local artifact you move yourself; do not publish it.",
        ],
      },
      {
        name: "memory",
        sub: ["ops"],
        job: "Claude memory-file activity: writes/edits the agent made to its ~/.claude/.../memory/*.md files.",
        signature: "ax memory ops [--events] [--days=N] [--limit=N] [--json]",
        flags: [
          { flag: "--events", desc: "raw op stream instead of the per-file rollup" },
          { flag: "--days=N", desc: "window (default 30)" },
          { flag: "--limit=N", desc: "cap rows (default 40)" },
        ],
        receipt: `$ ax memory ops --days=30
slug                       kind    writes  edits  sessions last_seen
MEMORY                     index        1    130        70 2026-06-17 10:44:33
recap-deck-unification     note         1      0         1 2026-06-17 10:44:06

116 notes  131 index edits  383 ops  86 sessions  (30 days)`,
        detail: [
          "Memory is model-driven: the agent saves memories by calling Write/Edit on files under ~/.claude/.../memory/, already captured as `edited` edges - this view labels and rolls them up.",
          "Default is a per-file rollup (notes vs the MEMORY index, writes vs edits, distinct sessions); --events gives the raw op stream.",
          "Recall (the memory context the harness injects into the system prompt) is not tracked - it never lands in the transcript, so it would need a live capture hook.",
        ],
      },
      {
        name: "dispatches",
        sub: ["compile-routing"],
        job: "Subagent dispatch table sorted by child cost, with a candidates view for cheap-model routing.",
        signature: "ax dispatches [--days=N] [--limit=N] [--candidates]",
        flags: [
          { flag: "--candidates", desc: "inherit + expensive + routing-class match, with est. savings" },
          { flag: "--economy", desc: "of routable dispatches, how many ran cheap vs expensive + Advise fire count" },
          { flag: "--advice", desc: "route advice → dispatch outcome: did advised dispatches run the suggested cheaper model?" },
          { flag: "--days=N", desc: "window (default 14)" },
          { flag: "--limit=N", desc: "rows in the table (default 30)" },
        ],
        receipt: `$ ax dispatches --candidates --days=14
ts                   agent_type    description           suggest   child_cost  est_savings
2026-06-11T14:22:08  general       run the test suite    sonnet         $1.84       $1.55
2026-06-10T09:51:30  general       lint and format       sonnet         $0.92       $0.78

total est savings: $2.33
top classes: run-tests ($1.55), lint-format ($0.78)`,
        detail: [
          "ax dispatches: the default table shows ts, agent_type, description, dispatch_model (\"inherit\" when unset), child_model, child_cost_usd, plus a summary (count, % inherit, total subagent cost).",
          "ax dispatches --candidates filters to inherit + expensive (fable/opus) dispatches that match a routing class, suggesting a cheaper model and estimated savings per dispatch.",
          "ax dispatches compile-routing is an alias of `ax routing compile` (writes ~/.ax/hooks/routing-table.json from the built-in defaults, preserving origin:user classes).",
          "ax dispatches --advice joins the hook advice ledger (~/.ax/hooks/advise-log.jsonl) to the dispatches it advised on and reports follow-through (did advised dispatches actually run the suggested cheaper model). Dark until the advise-tap accumulates rows.",
        ],
      },
      {
        name: "routing",
        sub: ["tune", "compile", "show"],
        job: "Routing-table operations: mine your dispatch history for new classes, regenerate, inspect.",
        signature: "ax routing tune|compile|show [--days=N] [--out=PATH]",
        flags: [
          { flag: "--dry-run", desc: "(tune) print proposals only" },
          { flag: "--emit-brief", desc: "(tune) write an agent-backtest brief for judgment cases" },
          { flag: "--apply=id,id", desc: "(tune) apply specific proposal ids post-brief" },
        ],
        receipt: `$ ax routing tune --dry-run --days=30
id                  pattern              suggest  count  addressable  judgment
run-tests           run * tests          sonnet      11       $14.20  no
lint-format         lint and *           sonnet       6        $5.40  no

2 proposals  addressable spend: $19.60  (30 days)`,
        detail: [
          "ax routing tune mines unmatched expensive inherit dispatches (two-token prefix clustering, ≥3 members) and auto-applies non-judgment proposals to the routing table as origin:user.",
          "Judgment-flagged classes (review/design/plan/audit/...) are never auto-applied; ship them via --emit-brief → agent backtest → --apply=ids.",
          "ax routing compile is a merge-preserving regenerate (defaults refresh, origin:user classes survive; refuses to overwrite a corrupt file).",
          "ax routing show prints the effective table with class origins.",
        ],
      },
      {
        name: "quota",
        job: "Live Claude plan usage (5h / 7d windows) from the Anthropic usage endpoint.",
        signature: "ax quota [--json|--statusline|--swiftbar] [--max-age=N] [--fresh]",
        flags: [
          { flag: "--statusline", desc: "one plain line for the Claude Code statusLine command" },
          { flag: "--swiftbar", desc: "SwiftBar/xbar menubar plugin body" },
          { flag: "--max-age=N", desc: "cache TTL seconds (default 60); --fresh forces a refetch" },
        ],
        receipt: `$ ax quota
window   used   resets in   source
5h        41%   2h 18m      live
7d        63%   3d 04h      live`,
        detail: [
          "Reads the Claude Code OAuth token (macOS Keychain \"Claude Code-credentials\", fallback ~/.claude/.credentials.json); never refreshes it.",
          "Responses are cached at ~/.ax/quota-cache.json so statusline/menubar callers can poll freely; fetch failures degrade to the stale cache.",
          "--json, --statusline, and --swiftbar are mutually exclusive. Render-only modes never fail loud - they print a quiet \"quota n/a\" and exit 0.",
        ],
      },
      {
        name: "thinking",
        job: "Extended-thinking and reasoning-effort analytics, per model and source.",
        signature: "ax thinking [--days=N] [--json]",
        flags: [
          { flag: "--days=N", desc: "window (default 14)" },
          { flag: "--json", desc: "machine output" },
        ],
        receipt: `$ ax thinking --days=14
model                 sessions  think_turns  think%   think_tokens
claude-opus-4               18           94   41.2%        612,400
claude-sonnet-4             54          120   18.7%        201,330`,
        detail: [
          "Thinking volume (blocks/tokens) is counted from thinking content blocks at ingest; rows ingested before the fields existed read zero until a re-ingest backfills them.",
          "Reasoning-effort distribution spans sources: Codex turn_context effort and Claude settings.json effortLevel stamped on sessions active at ingest time.",
        ],
      },
      {
        name: "prompts",
        job: "Reverse search the prompts you typed, across every harness - the Ctrl+R your agent never had.",
        signature: "ax prompts [-q TEXT] [--days=N] [--limit=N] [--here|--project=PATH] [--json] [--tsv]",
        flags: [
          { flag: "-q, --query=TEXT", desc: "case-insensitive substring; omit to browse" },
          { flag: "--days=N", desc: "window (default 90)" },
          { flag: "--limit=N", desc: "rows (default 40)" },
          { flag: "--here | --project=PATH", desc: "scope to a directory subtree" },
          { flag: "--tsv", desc: "line-oriented stream for fzf/atuin (newlines escaped)" },
          { flag: "--json", desc: "machine output, text unescaped" },
        ],
        receipt: `$ ax prompts -q duckdb --days=30 --limit=3
when              harness      ×  prompt
2026-08-17 06:48  claude          are we using https://duckdb.org/docs/lts/guides/sq…
2026-08-17 06:34  claude          currently we are building v2 of the ax with duckdb…

(3 of 25 distinct prompts, last 30 days - raise --limit)`,
        detail: [
          "Not the same question as recall: recall is full-text search over everything SAID in a session (assistant turns, subagents, commits, skills), while this answers \"what did I ask for\". Rows are deduped by text with a repeat count, newest first.",
          "Ships no picker on purpose - fzf and atuin already do fuzzy/exact/negation better than a bundled TUI would, so --tsv emits a stream you pipe into whichever you use. Newlines become a literal \\n so every prompt is one line; multi-line handling is exactly what a line-oriented consumer cannot fix after the fact.",
          "\"You typed\" is decided by the ingest classifier, not by this command: subagent sources are excluded (a dispatch brief is a real task, but an agent wrote it) and harness-injected blocks are classified as context at ingest.",
        ],
      },
      {
        name: "digest",
        job: "Your ranked digest board - the ax signal a session-start hook pushes into the agent's context so value arrives without being asked for.",
        signature: "ax digest [--json] [--refresh]",
        flags: [
          { flag: "--refresh", desc: "recompute the snapshot now instead of waiting for the background catch-up ingest" },
          { flag: "--json", desc: "print the raw snapshot JSON" },
        ],
        receipt: `$ ax digest
[ax] your board (14d window):
  - repair-loop (927 LOC churned, 1 failed check: test)
      -> ax sessions churn --here
  - routing could save ~$292/wk (61% inherit)
      -> ax dispatches --candidates
  - 6 improve proposals pending
      -> ax improve recommend`,
        detail: [
          "A derive-tagged ingest stage writes ~/.ax/digest.json every ingest; the surface-digest hook reads it, dedups against ~/.ax/digest-shown.json (6h window, count cap, resolved-drop), and injects the top 3 at session start.",
          "Sources: open improve proposals, routing savings, repair-loop churn, and quota burn (surfaced only above 70%). Compute and surface are split by the snapshot file, so a DB hiccup never blocks session boot.",
        ],
      },
      {
        name: "usage",
        job: "Your ax utilization: total runs, active days, top commands, agent-vs-tty split, and the surface you have never touched.",
        signature: "ax usage [--json] [--days=N]",
        flags: [
          { flag: "--days=N", desc: "window in days (default 30)" },
          { flag: "--json", desc: "machine output: full UsageRollup JSON" },
        ],
        receipt: `$ ax usage
[ax] usage (30d): 147 runs across 18 active days  (agent 89 / tty 58)
top commands:
  ingest                   42
  sessions                 31
  improve                  19
  cost                     14
  quota                     9
  dispatches                8
  thinking                  7
  recall                    5
3 never used: tui, share, dojo`,
        detail: [
          "Usage records are written at every invocation (including failures) to ~/.ax/usage.jsonl and imported into ax_invocation at ingest time. Run ax ingest first to see populated results.",
          "The never-used list shows visible top-level commands with zero invocations in the window - a quick way to spot surface you have not explored.",
        ],
      },
    ],
  },
  {
    eyebrow: "$ review proposals",
    title: "The experiment loop",
    blurb:
      "ax mines repeated mistakes and proposes small, repo-specific fixes - reviewed one at a time, then measured at +3 / +10 / +30 sessions.",
    commands: [
      {
        name: "improve",
        sub: [
          "recommend",
          "accept",
          "reject",
          "list",
          "show",
          "lint",
          "checkpoint",
          "verdict",
          "propose",
          "analyze",
          "housekeep",
          "reset",
        ],
        job: "Rank proposals, accept them as task briefs or scaffolds, and track verdicts over time.",
        signature: "ax improve recommend|accept <id>|lint|show <id>|verdict [<id>]",
        flags: [
          { flag: "--apply", desc: "(recommend) interactive accept loop" },
          { flag: "--with-agent", desc: "(accept) dispatch a subagent to enrich a scaffolded skill" },
          { flag: "--set <verdict>", desc: "(verdict) lock adopted|ignored|regressed|partial|no_longer_needed" },
        ],
        receipt: `$ ax improve recommend --limit=3
  freq  conf    title
     7  high    Add a retry skill for flaky uploads
     4  med     Route test-suite dispatches to sonnet
     3  med     Guard against editing on main

[copied to clipboard]`,
        detail: [
          "ax improve recommend ranks open proposals by confidence × recency × frequency and prints paste-ready blocks with <!--ax:id--> provenance markers.",
          "ax improve accept <id> emits a .ax/tasks/<id>.md brief by default; --auto-scaffold writes the artifact directly, --with-agent enriches it with a subagent.",
          "ax improve lint reconciles grounded agent files (AGENTS.md / CLAUDE.md / skills) against the DB and removes consumed task briefs.",
          "ax improve checkpoint computes snapshots at +3/+10/+30 sessions; ax improve verdict locks the final outcome.",
          "ax improve propose is the agent write-path (read one proposal as JSON); analyze and housekeep emit briefs and sweep stale loop state.",
        ],
      },
      {
        name: "retro",
        sub: ["emit", "list", "pending", "brief", "reflect", "meta", "plan"],
        job: "Session retros - structured reflections (tried · worked · failed · next) that feed the loop.",
        signature: "ax retro pending|brief --session=<id>|emit|list|reflect",
        flags: [
          { flag: "--since=N", desc: "(pending) backlog window in days (default 7)" },
          { flag: "--from-file=<json>", desc: "(emit) ingest an agent's {tried,worked,failed,next} payload" },
          { flag: "--session=<id>", desc: "(brief) write a reviewer brief for one session" },
        ],
        receipt: `$ ax retro pending --since=7
2 session(s) pending retro, since=7d limit=20:
  session:9b2c1f4a  [claude-code]  acme-api  idle=2026-06-12T11:02:14Z
  session:71d0e8aa  [codex]        acme-api  ended_at=2026-06-11T16:40:08Z`,
        detail: [
          "The retro loop is pull-based: /retro surfaces and drains the backlog when you run it. ax does not use a Stop hook.",
          "ax retro pending lists sessions with no `reviewed` edge yet (idle or ended); claude-subagent rows are hidden by default.",
          "ax retro brief --session=<id> writes .ax/tasks/retro/<key>.md for the retro-reviewer subagent.",
          "ax retro reflect walks clustered retro-derived proposals interactively; meta emits a JSON snapshot for a deep retro; plan registers an agent-drafted plan as a proposal.",
        ],
      },
      {
        name: "dojo",
        job: "Training agenda: spends surplus plan quota on a prioritized self-improvement work list.",
        signature: "ax dojo [--budget=N] [--until=HH:MM] [--spar] [--days=N] [--json]",
        flags: [
          { flag: "--budget=N", desc: "cap the spend envelope at N% of the binding quota window" },
          { flag: "--until=HH:MM", desc: "deadline for this session (default: earliest window reset)" },
          { flag: "--spar", desc: "opt into adversarial spar items (needs >=30% spendable quota)" },
        ],
        receipt: `$ ax dojo
budget    37% of 7d window spendable  ·  until 22:59 (reset)
agenda
  1  lock 2 pending verdicts            (improve)
  2  drain 1 unfilled .ax/tasks brief   (task)
  3  mint proposals - open pool < 3     (recommend)
fed to the ax:dojo skill loop`,
        detail: [
          "ax dojo composes a budget envelope from the quota module (binding window remaining minus a 15% reserve, deadline = earliest window reset) and a derived, self-clearing item list.",
          "Items: pending verdicts, unfilled .ax/tasks briefs, judgment-flagged routing backtests, proposal minting (when the open pool < 3), churn-hotspot experiments, opt-in spar, and an explore fallback.",
          "Each item vanishes once the underlying system records the work (verdict locked, brief consumed, proposal created) - the agenda is stateless between runs.",
          "Consumed by the ax:dojo skill loop; drafts land in ~/.ax/dojo/outbox/ and a per-day report in ~/.ax/dojo/reports/.",
        ],
      },
      {
        name: "wrapped",
        sub: ["generate", "publish"],
        job: "Agent-authored Wrapped recap cards for the dashboard landing.",
        signature: "ax wrapped generate [--force] | ax wrapped publish [--file=PATH]",
        flags: [
          { flag: "--force", desc: "(generate) overwrite an existing brief" },
          { flag: "--file=PATH", desc: "(publish) read { cards: [...] } JSON from a file instead of stdin" },
        ],
        receipt: `$ ax wrapped publish --file=cards.json
published 6 wrapped cards - the dashboard landing serves them now`,
        detail: [
          "ax wrapped generate emits .ax/tasks/wrapped-generate-<date>.md - a brief instructing an agent to mine the graph and write recap cards.",
          "ax wrapped publish replaces the wrapped_card set from { cards: [{question, headline, body, sensitivity?}] } JSON.",
        ],
      },
      {
        name: "directives",
        sub: ["mine", "list", "ngrams", "workflows"],
        job: "Mine candidate directive turns by lift, track proposals, inspect the n-gram lift table, and surface recurring skill-arc workflows.",
        signature: "ax directives mine [--days=N] [--emit-brief] | list [--status=...] | ngrams [--limit=N] | workflows [--emit-brief]",
        flags: [
          { flag: "--emit-brief", desc: "(mine/workflows) write agent brief to .ax/tasks/" },
          { flag: "--days=N", desc: "(mine) look-back window in days (default 90)" },
          { flag: "--status=open|all", desc: "(list) filter by proposal status (default open)" },
          { flag: "--limit=N", desc: "(ngrams) cap rows (default 50)" },
          { flag: "--json", desc: "machine output on any sub-verb" },
        ],
        receipt: `$ ax directives mine --days=90
#    score  src    pattern             ts          session              text
1     2.41  lift   always use         2026-06-20  session:7f2a3b4c     always use Effect.gen for...
2     1.88  lift   prefer typed       2026-06-19  session:9d1e0a2f     prefer typed schemas over...

12 candidates (90 days)  emit brief: ax directives mine --emit-brief`,
        detail: [
          "ax directives mine ranks user-turn candidates by n-gram lift (learned from correction events at ingest); --emit-brief writes .ax/tasks/directives-<date>.md for agent review, --json emits raw scored rows.",
          "ax directives list shows tracked directive proposals (guidance_proposal.section=directives), sorted by recurrence; --status=all includes accepted/rejected.",
          "ax directives ngrams shows the learned per-user directive lift table (directive_ngram rows sorted by lift desc); lift = outcome-rate / base-rate, higher = stronger directional signal.",
          "ax directives workflows mines recurring skill-arc workflows (ordered sequences of skills length 3–6 across ≥ 3 sessions, gapped + maximal; fixed 12-week window); --emit-brief writes .ax/tasks/workflows-<date>.md for agent review.",
          "Accepted proposals land via: ax improve accept <id>. Directive mining runs at ingest (derive phase); re-run ax ingest to refresh the lift table. MCP: directives_list.",
        ],
      },
    ],
  },
  {
    eyebrow: "$ rank your skills",
    title: "Skills & roles",
    blurb:
      "What skills you actually use, what they cost in corrections, and how they map to roles in your workflow.",
    commands: [
      {
        name: "skills",
        sub: [
          "audit",
          "receipt",
          "search",
          "stats",
          "recent",
          "unused",
          "taste",
          "weighted",
          "pairs",
          "recovery",
          "classify",
          "tag",
          "lint",
          "by-role",
          "roles",
        ],
        job: "Skill-graph queries: usage ranking, classification into roles, and co-occurrence.",
        signature: "ax skills weighted|by-role <role>|roles <skill>|classify|tag <skill> <role>|lint",
        flags: [
          { flag: "--window=Nd", desc: "(weighted) usage window for the ranking" },
          { flag: "--confidence=N", desc: "(tag) 0-1, default 1.0; --rationale=\"...\" annotates" },
          { flag: "--remove", desc: "(tag) delete an existing user-source role edge" },
        ],
        receipt: `$ ax skills weighted --window=30
skill                          role          runs  weight
test-driven-development        verification    61    8.4
systematic-debugging           execution       44    6.1
requesting-code-review         verification    22    3.0`,
        detail: [
          "ax skills audit joins recent recorded invocations and auto-loads with cached file sizes. It ranks review candidates without starting an ingest. --share removes private identifiers and prints a local report; no upload occurs.",
          "ax skills receipt --before=PATH --after=PATH compares file bytes and hashes without changing files. --share omits hashes. Quality, cost, and quota improvements remain unmeasured.",
          "ax skills weighted ranks skills by usage × role-weight; classified skills score higher and it enters doctor mode when many are unclassified.",
          "ax skills classify bulk-emits .ax/tasks/classify-*.md briefs for unclassified skills with ≥3 invocations.",
          "ax skills tag <skill> <role> writes a plays_role edge (source=user, idempotent); ax skills lint applies filled briefs as source=brief edges.",
          "ax skills by-role <role> and ax skills roles <skill> read the role graph back. Provider built-in tools are hidden unless --include-tools.",
        ],
      },
      {
        name: "roles",
        job: "List the known role labels with skill counts.",
        signature: "ax roles [--json]",
        flags: [{ flag: "--json", desc: "machine output" }],
        receipt: `$ ax roles
role           skills
framing             8
execution          21
verification       14
(unclassified)     37`,
        detail: [
          "Role labels are semantic categories (framing, execution, verification, ...) tagged on skills via plays_role edges; the list includes roles with 0 skills.",
        ],
      },
      {
        name: "signals",
        job: "Cross-session relation signals (e.g. fragility cascades) derived from the graph.",
        signature: "ax signals",
        flags: [],
        receipt: `$ ax signals
fragility-cascade   3 sessions  acme-api/uploader.ts
correction-loop     2 sessions  flaky integration test`,
        detail: [
          "Pairs with `ax sessions metrics` (per-session scalars) - signals surface the cross-session relations behind them.",
        ],
      },
    ],
  },
  {
    eyebrow: "$ guard the harness",
    title: "Hooks SDK",
    blurb:
      "Author agent hooks once in typed Effect TS and run them on Claude Code + Codex. Verdicts fail open.",
    commands: [
      {
        name: "hooks",
        sub: [
          "config",
          "add",
          "remove",
          "edit",
          "disable",
          "enable",
          "init",
          "install",
          "backtest",
          "summary",
          "invocations",
          "session",
          "cases",
        ],
        job: "Scaffold, install, and backtest typed hooks, plus CRUD over provider hook configs.",
        signature: "ax hooks init | install <file>|--all | backtest <file> | cases | config",
        flags: [
          { flag: "--providers=claude,codex", desc: "(install) fan-out targets" },
          { flag: "--all", desc: "(install) register the dispatcher (all guards, one spawn) + migrate legacy entries" },
          { flag: "--daemon", desc: "(install --all) install the warm daemon shim instead (POST /hooks/eval, falls back to the bundle)" },
          { flag: "--dir=~/.ax/hooks", desc: "(install --all) workspace holding the dispatcher" },
          { flag: "--days=N", desc: "(backtest) replay window (default 30)" },
          { flag: "--scope=global|project|local", desc: "(install/add) where the hook lives" },
        ],
        receipt: `$ ax hooks backtest ~/.ax/hooks/enforce-worktree.ts --days=14
enforce-worktree  -  14 days
  replayed   208 tool_call rows
  would block  6   (edits on main)
  allow      202
  warn         0   defects fail OPEN`,
        detail: [
          "A hook is one file in ~/.ax/hooks/ default-exporting defineHook({ name, events, matcher, run }); the fire path is `bun <file>.ts` (~70ms, no ax CLI in the hot path).",
          "ax hooks init scaffolds the workspace (package.json + starter guard hooks); re-run after the SDK moves since the dep is an absolute path.",
          "ax hooks install fans a hook file into provider configs idempotently; --all registers the single dispatcher (one spawn multiplexes every guard) and migrates off legacy per-guard entries; Codex requires interactive trust approval before new entries fire.",
          "ax hooks backtest replays historical tool_call rows through the hook in-process (state-dependent checks use CURRENT repo state).",
          "ax hooks cases runs deterministic feedback-case backtests (enforce-worktree candidate query + pass/fail verdict).",
        ],
      },
    ],
  },
  {
    eyebrow: "$ publish your profile",
    title: "Profile & community",
    blurb:
      "Render your local profile and, with explicit consent, publish it to a public gist, GitHub profile README widget, or human-reviewed community pattern PR.",
    commands: [
      {
        name: "profile",
        sub: ["show", "publish", "widget", "unpublish"],
        job: "Render, publish, widgetize, or unpublish your ax profile (stats + rig + taste).",
        signature: "ax profile show [--window=N] | publish [--yes] | widget [--window=N] [--yes] | unpublish | interview [submit]",
        flags: [
          { flag: "--window=N", desc: "days of history to summarize (default 30)" },
          { flag: "--no-cost", desc: "omit cost figures (sticky across republishes)" },
          { flag: "--yes", desc: "(publish/widget) skip the first-run consent prompt" },
        ],
        receipt: `$ ax profile show --window=30
ax profile - @octocat  (last 30d)

42 sessions  ·  3.1M tokens  ·  ~$61 est
18 active days  ·  6-day streak  ·  harnesses: claude-code, codex`,
        detail: [
          "ax profile publish creates a public gist once and PATCHes it in place; the first run shows the exact JSON, asks for consent, then opens a community registration PR.",
          "ax profile widget creates or updates `username/username` README.md with a marker-delimited block; re-runs replace only the ax markers.",
          "--if-stale=<hours> guards repeat runs: a no-op until first consent, then it republishes/refreshes only once the gist is that stale.",
          "ax profile unpublish deletes the gist and local publish state (and resets the sticky --no-cost).",
          "ax profile interview emits a brief; an agent interviews you (draft-then-confirm) and pipes the result to `ax profile interview submit`, which validates it into ~/.ax/profile-highlights.json. The next `ax profile publish` folds these user-authored highlights into your gist.",
        ],
      },
      {
        name: "contribute",
        sub: ["pattern"],
        job: "Promote a local taste pattern, or author one through guided fields, into the community pattern registry.",
        signature: "ax contribute pattern [--pattern=<index|category/name|name>] [--fresh] [--yes]",
        flags: [
          { flag: "--pattern=<selector>", desc: "pick a profile taste pattern by 1-based index, category/name, or bare name" },
          { flag: "--fresh", desc: "author a new pattern through structured prompts instead of opening a blank editor" },
          { flag: "--category=workflow", desc: "fresh-authoring category; must be one of the closed taste-pattern enum values" },
          { flag: "--sessions=N", desc: "fresh-authoring evidence count" },
          { flag: "--confidence=N", desc: "fresh-authoring confidence, 0 through 1" },
          { flag: "--yes", desc: "skip the final PR confirmation prompt" },
        ],
        receipt: `$ ax contribute pattern --pattern=workflow/small-review-loops
{
  "category": "workflow",
  "name": "small-review-loops",
  "summary": "Review the diff in small increments before expanding scope.",
  "evidence": { "sessions": 4, "confidence": 0.8 }
}

pattern PR: https://github.com/Necmttn/ax/pull/999`,
        detail: [
          "Default mode builds your local profile and shows a picker over `taste.patterns`; `--pattern` selects non-interactively.",
          "`--fresh` asks for the schema fields directly and validates them before opening a PR; there is intentionally no blank-editor path.",
          "The PR writes exactly one `community/patterns/<category>/<name>.json` file on a fork branch based on upstream main, and the PR body carries the Generated with ax attribution.",
          "CI validates the same taste-pattern schema and fails filename collisions; pattern PRs stay human-reviewed, unlike community registration PRs.",
        ],
      },
    ],
  },
  {
    eyebrow: "$ open local tools",
    title: "Dashboard & integration",
    blurb:
      "Serve the live dashboard, expose the graph to your agent over MCP, or open the terminal UI.",
    commands: [
      {
        name: "studio",
        job: "Open the local web studio over the last published snapshot; exits on its own once the client disconnects.",
        signature: "ax studio [--port=N]",
        flags: [
          { flag: "--port=N", desc: "studio port (default 1738)" },
        ],
        receipt: `$ ax studio
  studio + api      http://localhost:1738/`,
        detail: [
          "Ephemeral, not a daemon: it binds the port only while a client is connected and exits itself after an idle timeout (or a hard cap regardless of activity) - no pidfile, nothing to `status`/`stop`.",
          "Re-running `ax studio` while another instance already answers on the port prints its URL and exits 0 instead of an EADDRINUSE stack trace; a foreign listener gets a clean port hint.",
        ],
      },
      {
        name: "otlpd",
        job: "OTLP spool receiver (telemetry micro-listener): appends inbound OTLP JSON to the local spool.",
        signature: "ax otlpd",
        flags: [],
        receipt: `$ ax otlpd
ax otlpd listening on http://127.0.0.1:1738`,
        detail: [
          "A standalone micro-listener that spools OTLP JSON to disk without opening the full ax studio session; a LaunchAgent (com.necmttn.ax-otlpd) can keep it running.",
        ],
      },
      {
        name: "mcp",
        job: "Run a stdio MCP server exposing ax's read-only queries as tools to an agent.",
        signature: "ax mcp",
        flags: [],
        receipt: `$ ax mcp
ax MCP server ready (stdio) - 26 read-only tools
  recall  prompts  sessions_around  session_show  skills_weighted  ...`,
        detail: [
          "The session_show tool accepts turns: excerpt|full to return ordered normalized Turn content without reading harness-specific raw files.",
          "Exposes 26 read-only tools (recall, prompts, sessions_around, session_show, skills_weighted, skills_by_role, skills_roles, roles, improve_recommend, improve_show, improve_list, session_metrics, sessions_churn, signal_show, cost_models, cost_split, cost_images, cost_attribution, cost_cache, cost_routability, otel, runs_evidence, dispatches, dispatches_advice, dojo_agenda, directives_list).",
          "Mutating ops and git-resolved queries (sessions here/near) are intentionally not exposed.",
        ],
      },
      {
        name: "tui",
        job: "Open the interactive terminal dashboard (skills browser).",
        signature: "ax tui",
        flags: [],
        receipt: `$ ax tui
(opens the OpenTUI skills browser)`,
      },
      {
        name: "share",
        job: "Share a session view via the studio share viewer.",
        signature: "ax share <session-id>",
        flags: [],
        receipt: `$ ax share session:9b2c1f4a
share ready - open in the studio viewer`,
        detail: [
          "Builds a shareable view of one session; see the studio share viewer for the rendered output.",
        ],
      },
      {
        name: "star",
        job: "Star the ax repo from the CLI.",
        signature: "ax star",
        flags: [],
        receipt: `$ ax star
thanks - starred Necmttn/ax`,
      },
    ],
  },
  {
    eyebrow: "$ install & maintain",
    title: "Lifecycle",
    blurb:
      "First-run setup, health checks, and keeping the CLI up to date.",
    commands: [
      {
        name: "install",
        job: "One-shot setup: CLI link, skills, harness telemetry, and the optional OTLP receiver. Then it runs `ax setup`.",
        signature: "ax install",
        flags: [],
        receipt: `$ ax install
installed ax services
symlinked ax -> ~/.local/share/ax
running ax setup ...`,
      },
      {
        name: "setup",
        job: "Install the agent skills and hand first ingest to your agent via an onboarding brief.",
        signature: "ax setup [--agents=claude-code,codex] [--yes]",
        flags: [
          { flag: "--agents=...", desc: "which harnesses to wire up" },
          { flag: "--agent-prompt", desc: "print just the paste-to-agent onboarding block" },
        ],
        receipt: `$ ax setup --agents=claude-code
installed 3 skills
verified install - hand the onboarding brief to your agent`,
      },
      {
        name: "doctor",
        job: "Check local installation health (paths, cache freshness, skills).",
        signature: "ax doctor [--json]",
        flags: [{ flag: "--json", desc: "machine output" }],
        receipt: `$ ax doctor
  ok   platform: darwin - no daemon required; otlpd (macOS launchd) is available
  ok   data-dir: ~/.local/share/ax
  ok   cache: last successful ingest: 2026-08-17T06:06:49.861Z
  ok   otlpd: not installed (telemetry consent not granted; 'ax install --telemetry' opts in)`,
      },
      {
        name: "version",
        job: "Print the installed version and optionally check GitHub releases.",
        signature: "ax version [--check] [--json]",
        flags: [{ flag: "--check", desc: "compare against the latest GitHub release" }],
        receipt: `$ ax version
ax 0.29.0`,
      },
      {
        name: "update",
        job: "Update ax from the latest GitHub release.",
        signature: "ax update [--check]",
        flags: [{ flag: "--check", desc: "report whether an update is available without installing" }],
        receipt: `$ ax update --check
update available: 0.29.0 -> 0.30.0`,
      },
      {
        name: "daemon",
        job: "Retired. ax runs no background daemons; kept so the old command answers clearly.",
        signature: "ax daemon status",
        flags: [],
        receipt: `$ ax daemon status
ax no longer runs background daemons; the CLI reads a snapshot file directly.`,
      },
      {
        name: "uninstall",
        job: "Remove the launchd plists and the ax symlink.",
        signature: "ax uninstall [--purge]",
        flags: [{ flag: "--purge", desc: "also delete ~/.local/share/ax (binary + data)" }],
        receipt: `$ ax uninstall
removed launchd plists and the ax symlink`,
      },
    ],
  },
  {
    eyebrow: "$ sync the team rig",
    title: "Team",
    blurb:
      "Activate the shared .ax/ skills and agents committed to the repo into your local runtime, trust-gated per content hash. Iterate on artifacts privately in .ax.local/ before promoting. Executable hooks require a separate `ax team trust` review before installation.",
    commands: [
      {
        name: "team",
        sub: ["sync", "trust", "experiment"],
        job: "Sync the team's .ax/ rig, trust-review executable hooks, and iterate on artifacts in an isolated overlay before promoting.",
        signature: "ax team sync|trust|experiment <start|list|promote|drop> [--dry-run] [--yes] [--allow-branch]",
        flags: [
          { flag: "--dry-run", desc: "show what would change without writing anything (sync only)" },
          { flag: "--yes", desc: "approve activation / installation of new or changed artifacts" },
          { flag: "--allow-branch", desc: "bypass the default-branch guard for trust (advanced)" },
        ],
        receipt: `$ ax team sync --yes
[ax team sync]
activated 2:
  + skill:tdd
  + agent:reviewer
1 unchanged
gated (executable hooks - run \`ax team trust\` to install):
  ~ enforce-worktree

$ ax team trust --yes
[ax team trust] installed 1 executable hook(s)
  + hook:enforce-worktree`,
        detail: [
          "ax team sync: scans .ax/skills/, .ax/agents/, and .ax/hooks/ in the current git repo root. Skills and agents are non-executable and safe to copy; hooks in .ax/hooks/ are reported as gated but never activated.",
          "ax team trust: reviews + installs executable hooks from .ax/hooks/ using sha256 trust-on-change. Only installs when on the repo's default branch — refuses on feature branches.",
          "ax team experiment: isolate→iterate→promote loop. `start` copies or scaffolds an artifact into a gitignored .ax.local/ overlay; `list` shows active experiments; `promote` moves the overlay into committed .ax/ + stages with git add (open a PR after); `drop` discards the overlay. Sync annotates overlay artifacts as (experiment).",
          "Content hashes prevent re-activating unchanged artifacts (idempotent). Changed artifacts are re-activated and their trust records updated.",
          "Fail-safe: non-TTY without --yes prints a summary and exits without installing anything.",
          "v1 limitation: team hooks must be self-contained or import from @ax/hooks-sdk.",
        ],
      },
    ],
  },
];

/**
 * Every documented top-level command name, flattened. The freshness lint
 * diffs this against the real CLI command modules.
 *
 * Intentionally NOT documented here (and excluded by the lint allowlist):
 * hidden maintenance/plumbing verbs (derive, derive-signals, derive-intents,
 * insights, classifiers, report, costs, loc, pricing, context, hook, agents,
 * project, evidence, timeline) and the dev-only `dogfood` command.
 */
export const COMMAND_NAMES: readonly string[] = CLI_GROUPS.flatMap((g) =>
  g.commands.map((c) => c.name),
);
