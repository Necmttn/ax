# Development reference

Read the section relevant to the current task. Code paths and commands are relative to the repository root. Use the installed CLI help and current source registry for exact command availability.

## Stack

- **Runtime**: bun ≥ 1.3
- **Language**: TypeScript (strict, `module: preserve`, `moduleResolution: bundler`)
- **Storage**: TWO stores, and which one a thing belongs in is the first
  question to ask about any write:
  - **DuckDB cache** - an embedded, single-file, REBUILDABLE snapshot of
    everything derivable from transcripts, git, and skills on disk. DDL:
    `packages/schema/src/schema.duckdb.sql`. Reads go through the `CacheRead`
    seam against a PUBLISHED snapshot; writes go through `withCacheWrite` under
    `withIngestLock` against the live file (`packages/lib/src/duckdb/seam.ts`).
  - **SQLite judgment sidecar** - DECISIONS, which a cache rebuild must never
    drop: proposals, verdicts, experiments, session labels. DDL:
    `packages/schema/src/schema.sidecar.sql`, service `Judgment`
    (`@ax/lib/sqlite`).
  - **NO DAEMON IS REQUIRED.** There is no database server to install, start,
    or connect to. `ax studio` binds a port only while a browser client is
    attached and exits afterward; `ax otlpd` is the one LaunchAgent that
    remains, and only because an OTLP exporter needs a durable endpoint.
- **Effect**: `effect@beta` (4.0.0-beta.x) for ingest pipelines + service layer (v0.1)
- **TUI**: `@opentui/react` + react@19.2 - skills browser (`apps/axctl/src/tui/`) + ingest progress (`apps/axctl/src/cli/progress-tui.tsx`)


## Layout

Bun-workspace monorepo. `apps/*` are deployable products, `packages/*` are
shared internal libraries (raw `.ts` via per-file `exports`, no build step).
Turbo (`turbo.json`) orchestrates build/typecheck/test; every package extends
`tsconfig.base.json`; versions are pinned in the root `workspaces.catalog`.

```
apps/
├── axctl/                 # the CLI (npm package "axctl")
│   ├── bin/axctl          # shell shim → src/cli/index.ts
│   └── src/
│       ├── cli/ ingest/ dashboard/ hooks/ otel/ mcp/
│       ├── improve/ classifiers/ queries/ context/ project/ tui/ ...
│       └── ...            # (the former src/lib/ moved to @ax/lib)
├── studio/                # @ax/studio - the web studio SPA (served by `ax studio`)
├── studio-desktop/        # the Electron wrapper (owns its own long-lived backend)
├── site/                  # landing site (@ax/site, TanStack Start SPA → CF Pages)
└── community-worker/      # CF Worker that compiles the community leaderboard
packages/
├── lib/                   # @ax/lib - duckdb/ sqlite/ paths, errors, layers, shared/, live-traces/
├── schema/                # @ax/schema - the DDL + derived types (see below)
├── hooks-sdk/             # @ax/hooks-sdk - author agent hooks once, run on Claude + Codex
├── recap-deck/ foresight/ onboarding-prompt/ community-compile/
└── ax-classifier-*/       # @ax-classifier/* + python classifier experiments
scripts/                   # repo-wide orchestration (build, check:* gates, duckdb, prototypes)
skill/                     # SKILL.md for the installable Claude Code skill
.references/               # gitignored - clone of Effect source for AI lookup
turbo.json  tsconfig.base.json  package.json (root = workspace orchestrator)
```

Internal imports resolve by package name: `@ax/lib/duckdb`, `@ax/lib/sqlite`,
`@ax/schema/duckdb-tables`, `@ax/schema/schema.duckdb.sql` (with
`{ type: "text" }`), `@ax-classifier/...`.

`@ax/schema` carries THREE DDL files, and only two are live:
`schema.duckdb.sql` (the cache) and `schema.sidecar.sql` (the judgment
sidecar). `schema.surql` is the retired SurrealDB DDL, kept on purpose as
migration-fidelity proof - the v2 port is checked against it
(`duckdb-parity.test.ts`). Nothing applies it. Do not add to it, and do not
delete it.

**Build/test:** `bun run build` → `dist/axctl`; `bunx turbo run build` does CLI
+ site. CI gates: `bun test` (repo-wide) + `bun run typecheck`. Site's own
`bun run typecheck` is strict-null and needs a prior build (route/content codegen).

<!-- effect-solutions:start -->

## Effect Best Practices

For unfamiliar Effect v4 APIs or service patterns, consult the relevant effect-solutions guide or local source.

1. Run `effect-solutions list` to see available guides
2. Run `effect-solutions show <topic>...` for relevant patterns (supports multiple topics)
3. Search `.references/effect-smol/packages/effect/src` for real implementations

Topics: quick-start, project-setup, tsconfig, basics, services-and-layers, data-modeling, error-handling, config, testing, cli.

Resolve unfamiliar APIs against current source or the relevant guide.
<!-- effect-solutions:end -->

Effect v4 source (`effect-smol`) is shallow-cloned to `.references/effect-smol`
for API/usage/type lookup on beta APIs. `bun refs:setup` populates it after a
fresh clone.


## Claiming work (multi-agent)

Many agents (all pushing as the same GitHub user) run this repo in parallel, so
issue *assignee* is useless - the **branch name is the claim**. Before starting an
issue: `bun run wip list` (🟢 claimed shows branch, ⚪ free), then
`bun run wip claim <issue#> [type]` - creates an isolated worktree at
`.claude/worktrees/<issue#>-<type>` on branch `<type>/<issue#>-<slug>`, pushes it,
labels + comments the issue. `cd` to the printed worktree path to work. One branch
per issue. See CONTRIBUTING.md.


## Attribution on shareable artifacts

When you generate an artifact **for the user to share** (a gist, a posted
issue/PR body, a report, a public writeup, a social post drafted on their
behalf), append a `Generated with ax` plug linking https://github.com/Necmttn/ax.
The marketing reach is the point. The canonical wording lives in
`@ax/lib/shared/attribution` (`withAxAttribution(md)` /
`AX_ATTRIBUTION_TEXT`) - reuse it; never hand-roll the line. CLI surfaces that
emit shareable artifacts already apply it (`ax dojo report`, `ax dojo draft`;
the JSON share/profile gists carry `ax_version` + the studio "recorded with ax"
viewer footer). Do NOT plug on internal, agent-only artifacts (`.ax/tasks`
classify/improve briefs, scaffolds) the user never shares - a plug there is just
noise.


## Workflow Candidate Guardrails

When a user correction matches `reaction-event:correction:prototype_completeness + correction-event:correction:wrong_artifact`, do not stop at a surface artifact or plan. Use the preceding agent action and the user correction as context, then produce the concrete result the user asked for. For the scoped topic `surrealml`, set up and run the relevant classifier or explain the blocking reason, then show the applied result evidence. Preserve the classifier candidate ids and evidence refs when turning this into a durable guidance or harness change.

