# Make the agent improvement cycle reliable

Audit date: 2026-09-05.
Source commit: `455dff0a4624e74e03a50c78c4bc8b0cc108632b`.
Status: F01–F06 implementation is authorized. All nine corrections have pull requests. All local combined checks and all nine PR CI runs pass. Merge awaits an authenticated Fleetboard claim.

## Implementation status

The source findings below describe the audit baseline. The correction branches remain separate from main.

| Correction | Pull request | Status |
|---|---|---|
| Spool byte cursor | [#1125](https://github.com/Necmttn/ax/pull/1125) | Reviewed; CI passes |
| Spool retention state | [#1126](https://github.com/Necmttn/ax/pull/1126) | Reviewed; CI passes |
| F01: Production checkpoint schema | [#1135](https://github.com/Necmttn/ax/pull/1135) | Reviewed; CI passes |
| F05: Generated YAML | [#1136](https://github.com/Necmttn/ax/pull/1136) | Reviewed; CI passes |
| F06: Unavailable cost evidence | [#1137](https://github.com/Necmttn/ax/pull/1137) | Reviewed; CI passes |
| F04: Recoverable acceptance | [#1138](https://github.com/Necmttn/ax/pull/1138) | Reviewed; CI passes |
| F02: Artifact identity | [#1139](https://github.com/Necmttn/ax/pull/1139) | Reviewed; CI passes |
| Retired Studio ingest control | [#1141](https://github.com/Necmttn/ax/pull/1141) | Reviewed; CI passes |
| F03: Evidence and eligibility | [#1142](https://github.com/Necmttn/ax/pull/1142) | Reviewed; CI passes |

The first seven corrections pass 242 combined focused tests. The Studio correction removes 471 lines and restores its type check. F03 passes 301 affected tests. Its UTC correction passes 83 focused tests and an exact timestamp regression under UTC+8. The complete temporary-store cycle passes. Browser checks cover six display states. All local combined checks and all nine PR CI runs pass. Merge awaits an authenticated Fleetboard claim.

Final integration commit: [0e7c4d4a](https://github.com/Necmttn/ax/commit/0e7c4d4a610d9bc4a455d24c309882f68b9f2eb2).

- Full repository suite: 6,848 pass, 14 skip, zero failures; 24,172 assertions across 713 files.
- Root, Studio, and site type checks: pass.
- Required end-to-end suites: three pass. Three compiled cases initially skip before the binary exists.
- Compiled hook suite after build: four pass, zero skip.
- CLI and Studio build: pass with the existing tested DuckDB artifact.
- DuckDB dynamic library air-gap test: pass.
- Compiled CLI version and help: pass.
- Ten documentation, SQL, schema, and source checks: pass.
- Synthetic complete cycle and six browser display states: pass.

The first full run exposes a timezone test isolation error. The correction restores the effective process timezone. The repeated full suite passes. The application UTC correction also has a failing negative control.

The build uses `DUCKDB_DIST_DIR` to reuse the repository's tested database artifact. Root interrupts its own unnecessary native rebuild before this successful build. Source files remain clean after generated manifests return to their stubs.

F07–F12 and the product directions remain recommendations. This implementation does not establish causal improvement from artifact use.

## Assessment

Ax has useful evidence collection, recall, durable decisions, and verification signals. Its improvement cycle has important failures between these components.

The first priority is reliable measurement. Checkpoint calculation queries a column that the production schema does not contain. Its integration test creates that column. Other detectors can inspect the wrong artifact or interpret missing measurements as a resolved problem.

An agent needs evidence that a change improves work. Artifact creation, invocation, and a successful verdict write do not establish that result.

I recommend completing one small, measurable cycle before expanding automatic changes or adding more analysis surfaces.

## Scope and method

The review covers all five applications and nine shared packages at their module boundaries. Detailed inspection concentrates on ingest, judgments, proposals, artifacts, checkpoints, CLI/MCP contracts, project context, and packaging.

The CLI contains 1,115 tracked files. This is a review of critical paths and architecture, not a claim that every line receives equal inspection.

The review uses source inspection, independent review agents, existing tests, and temporary reproductions. It uses no private transcript content or production database writes.

The source snapshot excludes PR #1124 and the two spool corrections. PR #1124 has a separate review. PRs #1125 and #1126 have separate shipping work.

Not covered: live browser behavior, production workload profiling, operating-system coverage, current dependency advisories, and a comprehensive security penetration test. Security inspection covers selected HTTP origin checks, enrichment paths, and share redaction. No additional security vulnerability is established by that inspection.

## Priorities

Effort includes implementation and tests. S means hours; M means approximately a day; L means several days. Risk describes the correction itself.

| Order | Finding | Category | Impact | Effort | Risk | Confidence |
|---|---|---|---|---|---|---|
| 1 | F01: Restore checkpoint calculation | Correctness/tests | Measurement fails on the production schema | S | Low | High |
| 2 | F02: Use actual artifact identity | Correctness/design | Installed guidance and hooks receive wrong measurements | M | Medium | High |
| 3 | F03: Separate unknown evidence from verdicts | Correctness/design | Ineligible experiments receive substantive conclusions | M | Medium | High |
| 4 | F04: Recover interrupted acceptance | Correctness | Accepted proposals can lose their executable task | M | Medium | High |
| 5 | F05: Validate generated skill metadata | Correctness | Ordinary proposal text produces invalid YAML | S | Low | High |
| 6 | F06: Preserve failed reads in agent responses | Architecture | Agents treat missing data as a measured zero | M | Medium | High |
| 7 | F07: Expire obsolete directive scores | Correctness | Old evidence continues to affect new proposals | S | Medium | High |
| 8 | F08: Remove repeated directive scans | Performance | History growth increases repeated ingest work | M | Medium | High |
| 9 | F09: Resolve proposal details directly | Correctness/performance | Existing proposals outside the first page return 404 | S | Low | High |
| 10 | F10: Correct setup claims and sequence | Docs/product | Setup delays the first useful change and misstates network behavior | M | Low | High |
| 11 | F11: Give each build target one owner | Build | Build paths repeat compilation and staging | S | Low | High, static |
| 12 | F12: Move classifier contracts below the CLI | Architecture | Shared packages depend on application source layout | M | Medium | High |

### F01: Restore checkpoint calculation

Evidence:

- `apps/axctl/src/ingest/derive-checkpoints.ts:140` selects `session.created_at`.
- `packages/schema/src/schema.duckdb.sql:207` defines `started_at` and `ended_at`, with no `created_at`.
- `apps/axctl/src/ingest/derive-checkpoints.test.ts:19` creates a separate test schema with the missing column.
- `apps/axctl/src/cli/commands/improve.ts:557` calls the failing calculation.

A query against production DDL in memory produces:

```text
Binder Error: Referenced column "created_at" not found in FROM clause!
```

Use the supported session timestamp. Replace the incompatible test schema with production DDL. Add a complete command test with an accepted experiment and subsequent sessions.

The production call-site search also finds checkpoint calculation only in the manual checkpoint command. The retro skill reads verdicts without first refreshing measurements. Connect a bounded refresh to the explicit retro path or a successful snapshot publication. Preserve the existing on-demand operating model.

Do not add a permanent watcher to repair this connection.

### F02: Use actual artifact identity

Evidence:

- `apps/axctl/src/improve/lint.ts:307` records the file containing a hook marker.
- `apps/axctl/src/improve/lint.ts:530` stores that path in `experiment.artifact_path`.
- `apps/axctl/src/ingest/derive-opportunities.ts:70` accepts only a `.sh` artifact for hook matching.
- `apps/axctl/src/ingest/derive-opportunities.ts:420` uses that helper before reading hook invocations.
- `apps/axctl/src/ingest/derive-opportunities.ts:448` and `:469` ignore reconciled guidance paths.

A normal hook marker produces `settings.json` as its artifact path. The detector returns `null` for that file. Hook use therefore receives no credit through this path.

Guidance has a related failure. Bare `CLAUDE.md` and `AGENTS.md` targets resolve under the Claude home directory at `derive-opportunities.ts:96`. A repository guidance file can therefore be measured through an unrelated global file.

Record artifact location and executable hook identity separately. Use the reconciled path for guidance. Test acceptance, reconciliation, ingest, and measurement together. Include two repositories and two hooks with the same basename.

### F03: Separate unknown evidence from verdicts

Evidence:

- `apps/axctl/src/ingest/derive-checkpoints.ts:126` selects experiments using existence and an unlocked verdict alone.
- `apps/axctl/src/ingest/derive-checkpoints.ts:88` maps zero opportunities to `no_longer_needed` when frequency does not increase.
- `apps/axctl/src/ingest/derive-opportunities.ts:484` leaves automation and subagent detectors unimplemented.
- `apps/axctl/src/ingest/derive-opportunities.ts:433` matches hook use by time proximity.
- `apps/axctl/src/ingest/derive-opportunities.ts:451` treats every recent correction as a guidance opportunity.
- `apps/axctl/src/ingest/derive-opportunities.ts:473` treats a later file modification as addressed evidence.

With supplied session counts, unbuilt, retired, and unsupported experiments all receive `no_longer_needed`. This reproduction isolates verdict semantics from F01.

Add explicit eligibility and measurement coverage. Preserve states such as not applied, unsupported detector, insufficient exposure, unavailable data, and measured result.

An invocation establishes use. A file modification establishes a change. Neither establishes improved outcomes. Keep these observations separate from quality conclusions.

Limit exposure to the relevant repository, provider, task class, and applied artifact version. Use completed eligible sessions. Report the sample size and observation window with each suggestion.

The current session-count window is an intentional design. Its broad exposure definition is a documented v1 limitation. This finding addresses incorrect eligibility and missing-evidence conclusions, then recommends a measured extension of that design.

### F04: Recover interrupted acceptance

Evidence:

- `apps/axctl/src/improve/actions.ts:476` commits the accepted proposal and experiment.
- `apps/axctl/src/improve/actions.ts:486` publishes the task file afterward.
- `apps/axctl/src/improve/actions.ts:327` rejects another acceptance of the accepted proposal.
- `apps/axctl/src/improve/agent-accept.test.ts:268` covers database failure cleanup, but not publication failure recovery.

A forced rename failure leaves the first call failed and the retry at `wrong_status`. The accepted proposal has no usable task file.

Make publication recoverable. Record sufficient state to finish or repair the operation after interruption. A retry must preserve the established experiment identifier.

Test failures before database commit, after commit, during rename, and during retry. Verify file contents and durable state together.

### F05: Validate generated skill metadata

Evidence:

- `apps/axctl/src/improve/skill-scaffold.ts:58` takes the proposal hypothesis as a description.
- `apps/axctl/src/improve/skill-scaffold.ts:63` inserts it into YAML without serialization.

The ordinary hypothesis `Problem: repeated root checks` causes the YAML parser to reject the generated frontmatter.

Serialize frontmatter through the existing YAML facilities. Validate the artifact before recording successful creation. Test colons, quotes, newlines, Unicode, and empty normalized names through the actual skill parser.

Also verify discovery for each supported destination. The default directory at `skill-scaffold.ts:47` is Claude-specific. Directory existence alone cannot establish that another provider loads the artifact.

### F06: Preserve failed reads in agent responses

Evidence:

- `packages/lib/src/duckdb/query.ts:75` catches read errors and returns an empty array.
- `apps/axctl/src/queries/routability.ts:731` uses this behavior for four independent decision inputs.
- `apps/axctl/src/mcp/tools.ts:886` returns the calculated result without an explicit data-failure field.

A failed input can become zero spending or an empty opportunity set. A partial failure can also change a classification.

Keep graceful degradation for optional display data. Use strict reads for decision inputs. Return an explicit complete, incomplete, or unavailable status at transport boundaries.

Include the snapshot identifier, observation window, available providers, and missing inputs. Test one failed input at a time, including partially successful calculations.

This is an interface contract change. Migrate callers deliberately instead of changing every empty-array helper at once.

### F07: Expire obsolete directive scores

Evidence:

- `apps/axctl/src/ingest/derive-directive-ngrams.ts:79` calculates the current result set.
- `apps/axctl/src/ingest/derive-directive-ngrams.ts:81` only inserts or updates returned rows.
- `apps/axctl/src/queries/directive-ngrams.ts:237` limits current results.
- `apps/axctl/src/ingest/derive-proposals.ts:1120` reads all stored positive scores without freshness filtering.

Rows remain after their evidence expires or their rank drops below the selected set. Those rows continue to affect proposals.

Publish a complete derived score set atomically after successful calculation. An empty successful calculation must clear the previous set. A failed calculation must preserve the last complete set and report its age.

Do not delete proposal decisions as part of derived-score replacement.

### F08: Remove repeated directive scans

Evidence:

- `apps/axctl/src/queries/directive-ngrams.ts:88` repeatedly scans within sessions.
- `apps/axctl/src/queries/directive-ngrams.ts:221` scans all outcomes and turns for each turn.
- `apps/axctl/src/ingest/derive-directive-ngrams.ts:79` repeats this over 90 days for each stage execution.

A synthetic fixture with one outcome per independent session takes approximately 505 ms for 1,000 turns and 3,007 ms for 6,000 turns. These measurements exclude database time. They establish a scaling concern, not a production performance estimate.

Group and order sessions once. Calculate outcome flags once. Reuse those flags for phrase counts and the base rate.

Preserve timestamp ties and the forward-window contract. Add a scaling benchmark and incremental invalidation after the calculation is correct.

### F09: Resolve proposal details directly

Evidence:

- `apps/axctl/src/dashboard/contract/improve.ts:58` loads the proposal list for one impact request.
- `apps/axctl/src/dashboard/contract/improve.ts:59` searches that list for the requested identifier.
- `apps/axctl/src/improve/judgment-proposals.ts:211` defaults the list to 100 entries.
- `apps/axctl/src/dashboard/improve-proposals.ts:200` hydrates every listed proposal.

A valid proposal outside that list returns 404. Each request also processes unrelated proposals.

Use the existing single-proposal reader. Share only the necessary hydration operation. Test a requested proposal beyond the first 100 entries.

### F10: Correct setup claims and sequence

Evidence:

- `packages/onboarding-prompt/src/index.ts:29` states that ingest makes no outbound calls.
- `apps/axctl/src/ingest/model-pricing.ts:743` permits a network refresh.
- `apps/axctl/src/ingest/model-pricing.ts:751` performs that request.
- `apps/axctl/src/ingest/github-pr-stage.ts:181` calls the PR fetcher.
- `packages/onboarding-prompt/src/index.ts:43` requires skill classification before the improvement tour.
- `packages/onboarding-prompt/src/index.ts:44` requires profile and Wrapped work before that tour.

The network statement is too broad. This evidence does not establish transcript uploading. Describe local transcript handling and outbound metadata requests separately.

The setup path also asks users to complete several auxiliary tasks before attempting one useful workflow change. Provide a short path: ingest a relevant sample, verify coverage, inspect one repeated failure, and prepare one reversible correction.

Keep the profile and Wrapped capabilities available as optional follow-on work. Measure time to the first verified correction and user abandonment during setup.

### F11: Give each build target one owner

Evidence:

- `apps/site/package.json:9` and `:11` repeat preparation and Studio staging in prebuild and build.
- `turbo.json:10` requires a Studio build before the CLI build.
- `scripts/gen-studio-embed.ts:58` starts another Studio build.
- `apps/studio-desktop/package.json:12` and `:13` combine a prepackage lifecycle script with an explicit call to the same script.

The command structure repeats work. This audit does not measure the total build-time saving.

Give each output target one build owner. Make staging and embedding consume verified outputs. Preserve distinct hosted, local-service, and desktop targets.

Verify both direct package commands and Turbo execution. Test clean builds and cache hits.

### F12: Move classifier contracts below the CLI

Evidence:

- `packages/ax-classifier-direction-event/src/index.ts:1` imports the builder from CLI source.
- `packages/ax-classifier-verification-event/src/index.ts:1` does the same.
- `apps/axctl/src/classifiers/registry.ts:4` imports those packages back into the CLI.
- `apps/studio-desktop/scripts/stage-ax-source.ts:46` preserves this source layout during packaging.

Shared packages depend on their consuming application's file layout. Packaging must carry that coupling.

Move the existing classifier contract and builder into a small shared module. Keep classifier behavior and registration unchanged. Test package imports without the CLI source tree.

This does not require a general plugin framework.

## Product direction

These are design options, separate from the verified faults above.

### 1. Make one task-scoped improvement cycle the primary workflow

Reuse the current proposal and experiment identifiers. Give the agent one consistent response contract across CLI and MCP:

```text
scope + evidence + availability + next action + verification + recovery
```

The existing recommendation query has no effective repository filter at `improve/recommend.ts:94`. Its MCP interface omits project context at `mcp/tools.ts:498`. The proposal schema also lacks direct repository and provider scope at `schema.sidecar.sql:62`.

Add recorded scope before expanding autonomous application. An agent must know whether a lesson applies to this repository, provider, artifact version, and task.

The existing MCP recommendation path also returns CLI commands for acceptance. A client without shell access cannot complete that route. A bounded write interface can reuse the existing action service when a policy authorizes it.

Trade-off: scope requires provenance migration and explicit treatment of older unscoped proposals. Avoid guessing scope for old decisions.

### 2. Measure improvement independently from adoption

Use comparable eligible work to evaluate repeated failures, verification results, repair work, time, and cost. Treat skill invocation and file creation as separate observations.

Define one success measure for the initial pilot: a lower repeated-failure rate on eligible tasks without worse verification results. Show sample size, missing coverage, and observation limits. Do not describe an uncontrolled before/after comparison as causal proof.

Keep one active correction per selected pattern during the pilot. This makes attribution and recovery easier to inspect.

Trade-off: useful measurement arrives more slowly than a success label. It is more suitable for deciding which changes an agent should retain.

### 3. Reuse measured lessons in the next relevant task

`project/context.ts:39` returns project structure, verification, and diagnostics. `context/file-context-pack.ts` returns historical file evidence. Neither path selects verified experiment outcomes.

Add a small, scoped lesson section to an existing context response. Include evidence, applicability, artifact version, last measurement, and a reason for inclusion. Exclude retired and contradicted lessons.

Measure whether agents use the returned advice and whether the repeated failure decreases. Apply a response budget so historical material does not dominate the current task.

Trade-off: this needs reliable scope and verdicts first. It should follow F01–F06, rather than introduce another recommendation engine immediately.

## Dependency order

```mermaid
flowchart LR
    A[Production-schema measurement tests] --> B[Checkpoint repair]
    B --> C[Artifact identity and eligible exposure]
    D[Recoverable acceptance and valid artifacts] --> C
    E[Explicit data availability] --> C
    C --> F[Measured outcome]
    F --> G[Relevant lesson in the next task]
    G --> H[Observe comparable work]
    H --> F
```

First, repair F01 and add the real command test. Next, repair F02–F06 so the inputs and lifecycle are trustworthy. F07–F09 can proceed independently after their own characterization tests. F10 improves the first-use path. F11–F12 follow the critical product repairs.

The user authorizes the first group: F01–F06. These corrections cover measurement, artifact identity, eligibility, acceptance recovery, valid generated skills, and explicit unavailable evidence. The implementation status above records their progress.

## Evidence from verification

- Existing focused correctness tests: 63 pass.
- Independent production-DDL query: checkpoint calculation fails on the missing column.
- Temporary SQLite reproduction: publication failure followed by acceptance retry returns `wrong_status`.
- Temporary reconciliation: hook artifact becomes `settings.json`; the hook detector returns `null`.
- Supplied-count test: unbuilt, retired, and unsupported experiments receive `no_longer_needed`.
- Pure generated-skill check: an ordinary colon in the hypothesis produces invalid YAML.
- Static call-site review confirms the data-failure, stale-score, lookup-limit, and dependency findings.
- Synthetic performance timing supports F08. Production timing remains unmeasured.

The test gap is specific: some tests model individual functions accurately but use incompatible schemas or omit the next operation. Add a small production-schema workflow suite. More isolated tests alone will not close these gaps.

## Considered and rejected

- Keep DuckDB and SQLite separate. Rebuildable facts and durable decisions have different lifecycles.
- Keep published snapshots and locked writes. They provide a necessary consistency boundary.
- Keep the historical SurrealDB schema as migration evidence.
- Keep pull-based retrospectives. A permanent watcher is not necessary for this workflow.
- Keep the separate Electron preload bundle and distinct Studio build targets.
- Do not repeat the old navigation finding. The current source already has 12 default CLI commands and seven Studio destinations.
- Do not repeat old pricing amounts from `plans/`. Those measurements belong to an older baseline.
- Do not recommend a general signal framework or a repository-wide rewrite without a measured need.
- The existing empty-array read behavior is intentional for graceful display degradation. F06 concerns its use as decision evidence.

## Next verification gate

For selected implementation work, use isolated worktrees and the existing storage services. Consult Effect guidance before Effect changes.

Run focused behavioral tests first. Run `bun run typecheck` and `bun test` before merge. Use production DDL for store integration tests. Keep test data temporary. Disable automatic ingest and pin the snapshot for comparisons.

For UI changes, verify the corresponding browser behavior. For agent interfaces, test both empty data and unavailable data. For measurement changes, test another repository and unsupported providers.

---

_Generated with [ax](https://github.com/Necmttn/ax)._
