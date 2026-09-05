# Repository instructions

AX provides local memory and telemetry for coding agents. It reads transcripts, Git history, and skills into an embedded DuckDB cache.
Use Bun and the dependency versions in `package.json`. The service layer uses Effect v4 beta.

## Work and completion

- Work on an isolated branch and worktree. Preserve other agents' changes and resources.
- For issue work, follow the branch-claim procedure in [CONTRIBUTING.md](CONTRIBUTING.md#claiming-work-multi-agent). A GitHub assignee does not distinguish agents using the same account.
- Complete the requested implementation, relevant verification, and correction of failures caused by the change before reporting completion.
- Reuse authorization already given for the current task. A local check does not grant permission for an external write or production operation.
- Run focused checks during iteration. Before pushing code, run `bun test` and `bun run typecheck`, as required by CONTRIBUTING.md.
- Documentation-only changes need checks for document structure, references, and relevant documentation gates. Do not install or build unrelated applications for them.
- Use conventional commit messages without emoji. Name the product `ax` in user-facing copy; `axctl` identifies the binary or package.

## Storage invariants

Choose the store and access service before adding a read or write.

- Rebuildable data belongs in the DuckDB cache. Decisions, proposals, verdicts, experiments, and session labels belong in the SQLite judgment sidecar.
- Read the published cache through `CacheRead`. Do not open the live cache for query commands.
- Write the live cache through `withCacheWrite` under `withIngestLock`, then publish the completed snapshot.
- Ingest stages read their current run's writes through the write service. The published snapshot does not include those writes yet.
- Use `Judgment` for decisions. A cache rebuild must preserve the sidecar.
- Join cache and sidecar results in JavaScript; they are separate database engines.
- Declare new tables in the correct DDL and manifest. Preserve the event-layer write contract and declared stage writes.
- Preserve the retired `schema.surql` as migration-fidelity evidence. Do not add new schema to it.
- Cast DuckDB `CURRENT_TIMESTAMP` to `TIMESTAMP` before date arithmetic. The shipped build has no ICU extension.
- Raw write results do not decode BIGINT values. Cast numeric projections when callers require JavaScript numbers.
- For schema, spool, watermark, or query changes, read [storage details](docs/agents/storage.md) before implementation.

## Runtime constraints

- AX requires no database server. `ax otlpd` provides the durable OTLP endpoint; `ax studio` normally runs only while a browser client is attached.
- Read commands can start a detached freshness ingest. For stable-store tests, set `AX_NO_AUTO_INGEST=1` and pin `AX_DUCKDB_SNAPSHOT`.
- Do not use a Stop hook to run ingestion; it blocks completion on each turn.
- Preserve provider data and the judgment sidecar when repairing the cache. Check for an existing writer before starting a repair.
- For progress, studio, OTLP, or provider-event changes, consult the relevant section of [runtime details](docs/agents/runtime.md).

## Task-specific references

Load only the reference needed by the current task.

- [Development](docs/agents/development.md): workspace layout, Effect source lookup, and branch claims. Read its attribution section when creating an artifact for the user to share.
- [Commands](docs/agents/commands.md): session and skill queries, improvement experiments, costs, routing, and MCP integration.
- [Hooks](docs/agents/hooks.md): SDK adapters, hook installation, replay, provider contracts, and runtime behavior.
- [CONTEXT.md](CONTEXT.md): domain terms when naming tables, fields, or commands.
- [CONTRIBUTING.md](CONTRIBUTING.md): contribution and verification requirements.
- [Ship checklist](skills/ship-checklist/SKILL.md): when adding a graph write or analytic query, verify its on-demand read, agent-facing read, and distribution.

For unfamiliar Effect APIs, use the relevant guide or `.references/effect-smol/packages/effect/src`.
Use current source and `--help` for exact commands, table names, and registry contents. Do not treat historical counts in reference material as current measurements.

## Recorded workflow correction

<!--ax:guidance__workflow_candidate__b7717e979a1fb149-->
For the recorded prototype-completeness and wrong-artifact corrections, produce the requested running result. For `surrealml`, read the scoped correction in [development](docs/agents/development.md#workflow-candidate-guardrails) and preserve its classifier IDs and evidence references.
<!--/ax:guidance__workflow_candidate__b7717e979a1fb149-->
