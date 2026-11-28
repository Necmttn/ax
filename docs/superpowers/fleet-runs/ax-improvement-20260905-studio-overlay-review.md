# Review: issue 1140 - remove the retired Studio ingest control

- Worktree: /Users/necmttn/Projects/ax/.claude/worktrees/1140-fix
- Head: 801eef02 · Base: 455dff0a
- Scope: 5 files, +2 / -471. Read-only review. No source edit, no commit.
- Recorded checks reused, not repeated: Studio typecheck 0 errors, Studio build
  pass, 373 Studio/retired-endpoint tests pass with 832 assertions, root
  typecheck pass.

## Verdict

**No required correction exists.** The deletion is correct and complete. Three
findings follow, all informational.

## Checks performed

### 1. Deletion scope - correct

- `apps/studio/src/components/ingest-splash.tsx` had ONE export, `IngestSplash`
  (base file, line 50). Nothing else was lost with the file.
- No source reference to `IngestSplash`, `ingest-splash`, `api.ingest`, or
  `c.live.ingestTrigger` remains. The only matches are BRIEF.md and the historic
  plan `docs/superpowers/plans/2026-06-12-nav-rehome-pr2.md`, which is a record
  of the original build and must not change.
- `ingestTrigger` exists nowhere in `apps/` or `packages/`, so the removed call
  in `apps/studio/src/api.ts:542` could not compile. It was dead, not live.
- The server side agrees: `apps/axctl/src/dashboard/contract/web-handler.ts:90`
  records the retirement and
  `apps/axctl/src/dashboard/contract/skills-improve.test.ts:57` pins
  `isContractRequest("POST", "/api/ingest") === false`. Removing the client is
  deletion of dead code, not removal of a working feature.

### 2. Retained useIngestEvents refresh behavior - preserved

- `apps/studio/src/Shell.tsx:4` still imports the hook and `Shell.tsx:42` still
  calls it. Its result still drives the live indicator at `Shell.tsx:55-61`.
- `apps/studio/src/use-ingest-events.ts` depends only on `studioConnection`
  (`use-ingest-events.ts:3`) and the React Query client. It never used
  `api.ingest`, `IngestSplash`, or the removed CSS, so CLI-driven refresh and
  query invalidation are untouched.

### 3. Consumers of removed CSS selectors - none

All 18 removed selectors were searched across `apps/`, `packages/`, and
`scripts/`, excluding node_modules and markdown:

`.ingest-splash`, `.ingest-splash-panel`, `.ingest-stages`, `.ingest-stage`,
`.ingest-stage-row`, `.ingest-stage-skipped`, `.ingest-stage-skipped-list`,
`.ingest-stage-skipped-path`, `.ingest-stage-skipped-error`,
`.ingest-stage-skipped-overflow`, `.ingest-stage-glyph`, `.ingest-stage-name`,
`.ingest-stage-status`, `.ingest-stage-bar`, `.ingest-stage-bar-fill`,
`.masthead-ingest-btn`, `.masthead-ingest-error`, `@keyframes ingest-pulse`.

Zero consumers. The single text match is prose in
`apps/axctl/src/queries/run-evidence.ts:27`, which describes an import graph and
is not a class name. Braces in `apps/studio/src/styles.css` balance at 715/715,
so no rule block was cut in half.

## Findings

### F1 - INFORMATIONAL: two modules are now reachable only from their own tests

`apps/studio/src/use-ingest-stream.ts` and `apps/studio/src/poll-fallback.ts`
were imported by the deleted component (base `ingest-splash.tsx:4-5`). Their only
remaining importers are `apps/studio/src/use-ingest-stream.test.ts:3` and
`apps/studio/src/poll-fallback.test.ts:2`.

REPORT.md declares this boundary ("The existing stream decoder/hook and its tests
remain outside this bounded control removal"), so the scope call is deliberate
and recorded. No action in this change. A later change can remove them or name a
future consumer.

### F2 - INFORMATIONAL: a stale sibling comment, pre-existing and out of scope

`apps/axctl/src/dashboard/router/routes/live.ts:6` still reads "POST /api/ingest
is served by the contract router (contract/live.ts)". `web-handler.ts:90` and
the route tests say the opposite. The comment was already wrong at base 455dff0a
and the file is not in this five-file diff, so it is not a defect of this change.

### F3 - INFORMATIONAL: the lab.tsx comment edit is accurate

`apps/studio/src/routes/lab.tsx:21` replaces a comment that explained key sharing
with the mounted IngestSplash. `["daemon-version"]` now has one consumer, that
same query. The new wording claims only that repeat visits share the cached read,
which is true of the React Query cache across route mounts. No correction.

## Not re-run

No test or compiler run was repeated. The recorded results cover the changed
files, and no unchanged code was affected by this deletion.
