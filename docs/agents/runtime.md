# Runtime reference

Read the section relevant to the current task. Code paths and commands are relative to the repository root. Use the installed CLI help and current source registry for exact command availability.

## Reactivity

- **`ax otlpd` is the ONLY LaunchAgent** `axctl install` writes
  (`com.necmttn.ax-otlpd`). `ax-db`, `ax-watch`, `ax-derive-daily`,
  `ax-quota-refresh` and `ax-serve` are all gone: an embedded DuckDB file needs
  no daemon to hold it open, and the studio runs only while a client is
  attached. If you are about to add a background agent, the burden of proof is
  on you - the whole point of v2 is that a fresh install starts nothing.
- Ingest is on demand (`ax ingest --since=1`) **plus a read-driven freshness
  drive** - and "nothing is always-on" is NOT the same claim as "nothing ingests
  in the background". `cli/index.ts` wraps EVERY command in
  `withIngestStalenessPreflight`, and `maybeSpawnBackgroundIngest`
  (`queries/ingest-staleness.ts`) forks a DETACHED, output-silenced
  `ax ingest --since=1 --progress=off` when the graph is past
  `AX_STALE_INGEST_HOURS` and the debounce in
  `~/.local/share/ax/freshness-drive-state.json` has elapsed. Reading is what
  keeps the cache fresh now that the watcher LaunchAgent is gone. It is
  fail-open and never awaited; `AX_NO_AUTO_INGEST=1` / `AX_AUTO_INGEST=off`
  disables it.
  - **Consequence for anything you measure or test**: a plain read can start a
    writer. A publish landing mid-session will change what the next read returns,
    and two ingests racing is a real state, not a hypothetical - so pin
    `AX_DUCKDB_SNAPSHOT` (and `AX_NO_AUTO_INGEST=1`) in any test or benchmark
    that must see a stable store, and do not conclude "the data vanished" from
    two reads taken minutes apart.
- Do NOT add a Stop hook to drive ingest - Stop fires per turn and blocks the
  agent until ingest returns. The freshness drive exists so you do not need one.
- Weekly self-improve cron (`~/.claude/self-improve/run.sh`) does deep-scan backfill (planned wire-up)
- `ax-extract-workflow` skill (installable via `npx skills add Necmttn/ax`) frames "what made X work" investigations - triggers retro + session queries to surface the actual sequence of events behind a result.

### The studio is ephemeral (`ax studio`)

`ax studio` opens the local web studio over the PUBLISHED snapshot. It binds a
port only while a browser client is attached and exits on its own afterward -
there is no always-on daemon, no pidfile, and no `status`/`stop` verb
(`dashboard/serve-instance.ts` and `serve-control.ts` are deleted). It serves the
SPA at its own root so the dashboard fetches `/api/*` same-origin, which is what
made a loopback daemon reachable at all (the hosted
`https://ax.necmttn.com/studio/` could not reach one, and stays a mock-fixtures
demo).

The served bundle is the studio **daemon** build target (`base:/`, `mock:false`,
`apps/studio/dist`). `serveStudioAsset`
(`apps/axctl/src/dashboard/studio-assets.ts`) reads it off disk when running from
source, and from assets **embedded in the compiled binary** otherwise. The embed
is codegen: `scripts/build-axctl.ts` calls `scripts/gen-studio-embed.ts`
`writeManifest()` (builds studio + rewrites `studio-embed.gen.ts` with
`{ type: "file" }` imports so `bun build --compile` bakes the bytes in),
compiles, then `writeStub()` restores the committed empty stub so the manifest
never lands in git. Unknown non-asset routes fall back to `index.html` (SPA
routing); a missing `/assets/*` is a 404.

**Session deeplinks (#563)** - the stable route is
`http://localhost:<port>/sessions/<bare-session-id>`. `studioSessionUrl`
(`apps/axctl/src/nav/next-links.ts`) is the single source of that shape; agents
must NOT reconstruct it from frontend route code. Session-oriented outputs carry
it as a `NavLink` `url` transport (the third transport beside `call`/`cmd`, group
`navigate`): `ax sessions show`, `ax sessions here|around|near`, `ax recall`, and
the matching MCP tools.

`resolveStudioTarget` (`apps/axctl/src/cli/banner.ts`) supplies the port. Since
nothing is always-on, it CANNOT answer "is it live" - it always names the
default port with `live: false`, deliberately, because its callers are
latency-sensitive and no network probe is allowed there. `probeStudioPort` does
a real check, but only at `ax studio` startup, where a human is already waiting
on a server boot.

### Ingest progress rendering

`ax ingest` picks a renderer in `runCli` (`apps/axctl/src/cli/index.ts`), and the
default is SILENT when nobody is watching:

- `--debug` → raw trace JSON
- `AX_PROGRESS=off` → silent
- `--progress=plain` → plain per-stage stderr lines, any terminal
- interactive TTY (BOTH stdout and stderr) → the OpenTUI split-footer board
- forced but non-TTY (`AX_PROGRESS=on|pipeline|plain`, or
  `AXCTL_PROGRESS_FORCE_PIPELINE=1`) → plain lines
- non-TTY, not forced → silent, so piped and CI output stays clean

### OTLP receiver (`ax otlpd`, and also `ax studio`)

TWO processes accept harness OTLP/JSON, and the difference matters when you point
an exporter somewhere:

- **`ax otlpd`** is the durable endpoint and the ONE surviving LaunchAgent
  (`com.necmttn.ax-otlpd` -> `apps/axctl/src/otel/spool-server.ts`). It is
  database-free: it appends raw bodies to a spool directory, and a later
  `ax ingest` drains the spool into the `otel_*` tables. This is what
  `ax install` configures the harnesses to target.
- **`ax studio`** mounts the same three routes (`OtelGroupLive` in
  `dashboard/contract/otel.ts`) and appends to the same spool, so telemetry sent
  while the studio happens to be open is not lost. It is on-demand, so it is NOT
  an exporter target. `/api/version`'s `otlp_receiver` is DERIVED from the
  capability list rather than hardcoded, after a stretch where it answered
  `false` while `POST /v1/logs` on that very port returned 200.

Both accept:
`POST /v1/metrics` (Claude Code usage metrics) + `POST /v1/traces` (span
sources) + `POST /v1/logs` (Codex log events → `otel_log_event` table). NOTE:
Codex emits OTLP *logs* (events: conversation_starts, user_prompt, token usage),
NOT spans, and POSTs to the endpoint as-is, so its config targets `/v1/logs`
(struct-variant exporter, `protocol = "json"`; see install-config.ts); session
key is `conversation.id`; a curated allowlist drops transport noise
(websocket/sse-non-usage); token counts (input/output/reasoning/cached/tool)
land as typed columns. Bodies decode via Effect `Schema` (curated OTLP/JSON
subset, `apps/axctl/src/otel/`), normalize per-harness (`service.name` ->
harness label), and land in `otel_metric_point` / `otel_span` / `otel_log_event`.
A correlation pass at ingest finish draws `session -> telemetry_of -> otel_*`
edges by matching session ids (OTLP arrives before the transcript, so the
ingest run owns linking; idempotent, best-effort via `Effect.ignore`).
**Session-grain + incremental** (`apps/axctl/src/otel/correlate.ts`): one edge
per top-level session that has telemetry (the edge means "this session has
telemetry"; no data query reads it - enrichment joins `session_id` directly).
Only telemetry observed in the last 2 days is scanned, windowed on `observed_at`
(a range scan over recent rows - NOT a full GROUP BY over the whole ~1.5M-row
`otel_log_event`, which cost ~8s every ingest), then filtered to
existing+unlinked sessions in JS. Both sides are bare uuids now, normalized
through `bareUuid` (#610 was the SurrealDB-era `type::record("session:"+id)`
form mis-parsing hyphenated uuids as arithmetic -> zero edges; the trap is gone
with the engine, but keep the normalization - a harness can still hand you a
prefixed or wrapped id). Note the window predicate spells the clock
`CAST(CURRENT_TIMESTAMP AS TIMESTAMP)`: uncast, it does not bind at all in an
ICU-less build. OTLP cost is stored separately from file-parsed cost (no
double-count). Both receivers are fail-open (always 2xx so exporters never
retry-storm) and JSON-only (ax owns the harness config, so it forces
`http/json` - no protobuf decode, works in the compiled binary). `ax install`
writes the harness telemetry config
(`CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:1738`,
`http/json`; Codex `[otel]` block), idempotent + ax-marked. Provider name:
`otel`. Spec: docs/superpowers/specs/2026-06-15-otel-receiver-design.md.
**Co-existence with a user's own collector (#1014).** The Claude env rewrite
USED to overwrite a pre-existing `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` (e.g. a
team's Datadog) silently - no report, no doctor line, no backup.
`detectClaudeOtelReplacements` (`apps/axctl/src/otel/install-config.ts`) now
finds a FOREIGN (non-loopback) prior endpoint before the overwrite; install
warns, saves the original ONCE to `~/.ax/otel-previous.json`, and the `otel`
doctor check surfaces the redirect. `ax install --keep-otel` leaves an existing
foreign config untouched (ax OTLP surfaces stay dark; the user's collector keeps
receiving). `ax install --otel-forward` (#1017) makes ax ADDITIVE instead:
install captures the user's collector (endpoint + auth headers) from the
pre-rewrite env into `~/.ax/otel-forward.json` (0600), and the `otlpd` receiver
relays every accepted body onward - Claude -> ax -> the collector. The relay is
best-effort and fire-and-forget (`apps/axctl/src/otel/forward-relay.ts`): it
NEVER blocks the 2xx to the harness, so a down upstream cannot stall the
exporter. The forward set is resolved by `resolveForwardTargets`
(`forward-config.ts`), which forwards a signal ONLY when ax's rewrite actually
DIVERTS it (logs always; metrics/traces only with no explicit per-signal
endpoint) - forwarding a still-direct signal would DOUBLE-SEND. `--keep-otel`
and `--otel-forward` are mutually exclusive. ax forces `http/json`, so a
protobuf-only upstream fails the relay (surfaced, not fatal). The OTel-native
alternative is a local collector fanning out to both. The Codex path
(`applyCodexOtelToml`) was already shape-aware - it leaves a
deliberately-different exporter kind alone.

`ax otel [--days=N] [--json]` is the **read surface** for the receiver itself
(previously write-only - data landed in `otel_*` and only enriched insights, with
nothing to inspect it). Shows per `(harness, signal)` all-time row count +
freshness reduced to a health verdict (✓ flowing <6h / ⚠ stale <48h / ✗ cold /
· none); **coverage** (share of windowed TOP-LEVEL sessions whose uuid matches an
otel `session_id` - subagents excluded since OTLP is emitted at the top-level
session; measured by session_id match, NOT the `telemetry_of` edge, because that
is what enrichment actually joins on); and OTLP `claude_code.cost.usage` vs
transcript cost over the window (independent cross-check; per-event log token
sums are intentionally NOT surfaced - they double-count). Query:
`apps/axctl/src/queries/otel-rollup.ts` (deref-free, signals all-time,
coverage+cost windowed). MCP: `otel`. We keep OTLP **content-stripped** on
purpose - the prompts/responses/tool I/O another tool would scrape from OTLP
request bodies are already in `turn.text` / `tool_call.input_json|output_json`
from transcript parsing, so capturing bodies would only duplicate + re-leak them.

### Run evidence ledger (#578)

A metadata-only overlay on the normalized graph that answers, for a run:
objective, durable task state, tool-backed observations, verifier results, and
what was lost at compaction/resume boundaries - and distinguishes a model CLAIM
from tool-BACKED evidence. Two DuckDB cache tables (`run_evidence_event`,
`run_evidence_ref`) - cache, not sidecar, because every row is REBUILDABLE from
transcripts; the shared contract + deterministic builders live in
`@ax/lib/shared/run-evidence` (closed-set enums `kind`/`backing`/`ref_kind`/
`privacy_level`; rows REBUILDABLE - key = session+source_table+source_id, so
re-derive overwrites). Refs default to `ref_only` (no raw payloads); `backing`
is verifier-DERIVED from the source, never a producer trust label - no promotion.

The `run-evidence` ingest derive-stage (incremental by the since-window,
idempotent UPSERTs) is a **SQL MODEL pair** since #888
(`apps/axctl/src/ingest/models/run-evidence-{event,ref}.sql`, run by
`models/runner.ts` - header contract `-- model:`/`-- inputs:`/`-- rebuild:`,
window via `SET VARIABLE since_days`): the whole derivation executes inside
DuckDB, verification comes from the STAMPED `command_outcome.check_family`
column (written by the outcomes stage; the TS classifier in check-family.ts is
the single source - never re-implement it in SQL), and a version-marked cutover
wipes + fully re-derives when the model SQL changes. The TS builders in
`derive-run-evidence.ts` remain one release behind `AX_RUN_EVIDENCE_IMPL=ts`
with row-for-row parity pinned. It normalizes EIGHT structural
sources (`RUN_EVIDENCE_DERIVED_KINDS`): `tool_call`->tool_observation/tool_backed,
`command_outcome`->verification/verifier_backed (ONLY genuine checks via
`checkFamilyFromCommand` - not every success), `compaction`->boundary/derived (+
its summary text ->derived_summary, keyed `compaction_summary`),
`plan_snapshot`->task_state, earliest `task` user turn ->objective,
`hook_command_invocation` (real effects only) ->policy_decision/policy_backed,
`session.checkout` ->repo_state (no `dirty` - git ingest writes it always-false).
Also writes `run_evidence_ref` file refs from read/searched_file edges + `edited`
(turn->event bridge), paths HASHED. Every event is stamped with parent/root
ancestry from the `spawned` edge (run->child traversal). Read surface:
`ax runs evidence <session> [--json]` (`apps/axctl/src/queries/run-evidence.ts`) -
objective + repo headline lines, counts by kind + by backing (model_claim shown
even at 0), ref counts, latest-N timeline, Studio deeplink. MCP: `runs_evidence`.
Only `claim` (too noisy) + `artifact_ref` remain deferred. Spec/threads on #578.

### Segments (#902)

`ax segment export --sessions=<ids>|--since=Nd --out=<dir>` / `ax segment
import <dir> [--yes]` move session-scoped EVENT rows between ax stores as a
plain NDJSON directory. The table list + enrichment strip live in
`apps/axctl/src/segment/contract.ts` and ARE the `cli:segment-import` entry in
`NON_STAGE_WRITERS` (imported, cannot drift). Export runs COPY TO on the
READ_ONLY snapshot, manifest written LAST; explicit `--sessions` expand to
spawned descendants; enrichment columns (`ENRICHMENT_COLUMNS`) are EXCLUDED
from the projection - not nulled - so import's column-intersection upsert
(manifest cols ∩ local DDL, `read_ndjson(columns=...)` + `ON CONFLICT DO
UPDATE` over exactly that set; NOT the spool) can never clobber local
enrichment. Import also writes `__imported__/<kind>/<sha>` watermark marks
(`importedMarkPath` + `FileWatermark.knownContentSha` - the jsonl work-unit
refresh-skips a NEW path whose bytes carry an IMPORTED sha; since #955 only
`__imported__/` marks feed that set, never ordinary file marks), then triggers the
contract-driven re-derive (stages whose declared writes are all
derive/enrich/bookkeep) over `--since=ceil(now - min(started_at))` through the
exported `cmdIngest`. Catalogs never ride (dangling edges knit later by stable
ids); cost columns do NOT ride (enrichment-stripped since #937/#966 - the
importer's re-derive prices them against the local catalog). A segment
carries raw turn text - LOCAL artifact, never published, no attribution plug.

