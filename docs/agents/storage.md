# Storage reference

Read the section relevant to the current task. Code paths and commands are relative to the repository root. Use the installed CLI help and current source registry for exact command availability.

## The storage seam - read this before adding any query

Which store, and which side of the seam, is the FIRST question about any new read
or write. Getting it wrong does not error; it returns a wrong answer.

- **Reads** take `CacheRead` (`cacheRows` / `cacheFirst` / `read.raw`) against the
  PUBLISHED snapshot. A read must never open the live file.
- **Writes** take `withCacheWrite` under `withIngestLock`, against the live file,
  and publish at the end of the run. Ingest stages read their own run's writes
  through the WRITE service, not `CacheRead` - the snapshot does not have them yet.
- **High-volume JSONL-provider writes spool** (#886): the claude/codex/pi/omp
  stages wrap their write service in `withTableSpool` (`@ax/lib/duckdb/spool`),
  which buffers 15 hot tables in memory and lands them as one
  `read_ndjson(...) ON CONFLICT ("id") DO UPDATE` load per (table,
  column-signature) per flush; the shared jsonl work-unit flushes at 25k pending
  rows + stage end and DEFERS watermarks past the flush. Consequence: a spooled
  row is invisible to SQL until the flush, so a table any stage reads back
  same-run MUST stay direct - the allowlist + per-table rationale live on
  `INGEST_SPOOL_TABLES` (`apps/axctl/src/ingest/jsonl-work-unit.ts`), pinned by
  test. `session`, `skill`, and `plan_item` are the load-bearing exclusions.
- **The ingest watermark is two-tier** (#900): file-form marks store
  `(mtime_ms, size)` PLUS a SHA-256 of the parsed bytes in
  `ingest_file_state.sha`. Fast tier: stats match -> skip with no read.
  Durable tier (claude/codex/pi/omp; NOT the append-only otel spool): stats
  moved -> hash the bytes; identical hash (mtime churn, resync, touch) ->
  refresh the mark, SKIP the parse - the jsonl work-unit's third outcome
  beside processed/skipped. SHA-256 and never `stableDigest`/`Bun.hash` (a
  bun upgrade would invalidate every mark). A one-time per-kind eager
  backfill (sentinel `__content_hash_backfill__/<kind>`, version
  `CONTENT_HASH_VERSION`) hashed the existing corpus; it compares stats at
  WHOLE-ms grain because the walkers store `Date.getTime()` while
  `Bun.file().stat()` carries fractional ms. Module:
  `packages/lib/src/duckdb/watermark.ts`.
- **Decisions** (proposal, verdict, experiment, session_label) go to the SQLite
  sidecar via `Judgment`, never to the cache. A cache rebuild must not lose them.
- A command declares what it needs in its `RuntimeManifest`
  (`apps/axctl/src/cli/commands/manifest.ts`): `"cache" | "ingest" | "none"`.
  There is no `"db"`.
- Cross-store joins happen in JS: the cache and the sidecar are different engines
  and cannot be joined in SQL. Fetch the small side, build a Set/Map, filter.


## Schema rules of thumb

- A new table must be declared in the right DDL AND registered in its manifest
  (`packages/schema/src/duckdb-tables.ts` or `sidecar-tables.ts`, plus
  `SCHEMA_TABLES` in `apps/axctl/src/queries/insights.ts`). `session_label`
  shipped unregistered for a while precisely because nothing forced it.
- **The event-layer write contract (#893).** Every cache table carries a
  `layer` (`event` | `derived` | `bookkeeping`) in `TABLE_METADATA`, and every
  writer declares its writes: stages via `StageMeta.writes`
  (`{ table, mode: parse|enrich|derive|bookkeep }`), CLI/orchestration writers
  in `NON_STAGE_WRITERS` (`apps/axctl/src/ingest/stage/table-writes.ts`).
  Mode-vs-layer legality is pinned by `stage/table-writes.test.ts` (static)
  and `table-writes.behavior.test.ts` (fixture runs + per-table content
  digests - UPDATEs change no row count, so digests, not counts). Derived
  columns living on event rows are enumerated in `ENRICHMENT_COLUMNS`;
  derive-writes into event tables are enumerated in `WRITE_MODE_EXCEPTIONS`
  with a rationale. Growing either list is a design decision, not a fix for a
  red test. The ingest/derive stage TAG is NOT the layer authority - the
  `subagents` "derive" stage is a parser, `usage`/`advice` are external-ledger
  loaders, and `git` (tagged ingest) draws derived `produced` edges.
- Nested objects → JSON-encoded as a `VARCHAR` column, decoded at the read seam.
- `CURRENT_TIMESTAMP` is a TIMESTAMPTZ, and the DuckDB build ax ships carries NO
  ICU, so date arithmetic MUST cast it: `CAST(CURRENT_TIMESTAMP AS TIMESTAMP)`.
  Uncast, the statement does not bind at all. Guarded by
  `bun run check:timestamp-cast`.
- `write.raw` / `transaction.raw` apply NO column decoder, so a BIGINT arrives as
  a JS **bigint**: `typeof x === "number"` reads false and silently stores null,
  and `JSON.stringify` throws. Cast integer columns in the PROJECTION
  (`CAST(col AS DOUBLE) AS col`) so the next caller cannot forget. Guarded by
  `bun run check:raw-numeric-cast`.
- Skill names with `:` (plugin-namespaced) → encoded as `__` in row ids (see `packages/lib/src/skill-id.ts`)

