# mbp/measurement-eligibility - issue 1134

Worktree: `/Users/necmttn/Projects/ax/.claude/worktrees/1134-fix`, base `14c11505`.

## Plan that was executed

1. `apps/axctl/src/improve/measurement.ts` (+ test) - the one pure helper:
   eligibility, detector support, measured-JSON version reader, current
   recommendation projection. No store, no service.
2. `ingest/derive-checkpoints.ts` (+ production-DDL tests) - eligibility gate,
   ONE SQL statement per experiment (both opportunity counts + install-windowed
   session count + skill-candidate edge + version marker), null suggestions with
   reasons, the refresh table, in-transaction re-check.
3. `ingest/derive-opportunities.ts` + `opportunity-cache-version.ts` - the same
   eligibility gate, every form's window moved to the observed install, token
   bumped to `eligible-install-v3`.
4. `improve/verdicts.ts` (+ test) - history versus current projection.
5. `dashboard/improve-proposals.ts` + `packages/lib/src/shared/dashboard-types.ts`
   (+ tests) - optional measured fields preserved, `current_reason` added.
6. `dashboard/next-actions.ts` (+ tests) - verdict card only for an eligible,
   measured, nonnull suggestion.
7. `cli/commands/improve.ts` (+ text test) - pure formatters for the verdict
   list, the current line, the history lines and the checkpoint summary.
8. `apps/studio/src/components/experiments-section.tsx` (+ test) - exported pure
   display state; `insufficient data` / `detector unavailable` / lifecycle
   instead of `measuring…`.
9. `skills/retro/SKILL.md` (+ shipped-skill contract test) - checkpoint
   prerequisite before the reads, `AX_NO_AUTO_INGEST=1` on every read, failure
   branch, accept-emits-a-task-brief correction.

## Round-2 corrections (root review, /tmp/ax-1134-review-feedback.md)

Applied as one batch after the running sweep finished:

1. **Installation-time opportunity predicates.** Both opportunity counts in the
   per-experiment statement are now windowed on the observed install
   (`matched_at > ?`). The certificate proves the rows came from the corrected
   derivation, not that they came from the CURRENT installation, and the
   write-transaction guard only sees changes DURING the command. Regression:
   cached positive rows matched against a previous install, with the new install
   already recorded, measure zero.
2. **Strict current projection.** `currentCheckpointProjection` now requires
   `measurement_status === "measured"` and a finite, non-negative opportunity
   count. Regressions cover missing/unknown status and missing, non-numeric,
   NaN, infinite and negative counts.
3. **Historical checkpoint IDs.** A refresh writes `existing.id`, so a
   noncanonical historical row is updated in place instead of being shadowed by
   a second canonical row - which would also point the transaction's
   `user_verdict` re-check at a row nobody reviewed. Regression covers both an
   unreviewed and a reviewed noncanonical row.
4. **Real candidate resolution in BOTH readers.** The checkpoint statement joins
   `skill_candidate`, and `derive-opportunities` builds `candidateByProposal`
   through the same join. A dangling edge no longer selects the legacy detector;
   the supported `tool=<name>` trigger takes over. Regressions on both sides,
   including a production-DDL opportunities case that derives a row through the
   fallback.
5. **Action-card projection reuse.** `verdictCards` calls
   `currentCheckpointProjection` with an explicit locked-experiment exclusion
   instead of restating version/status/count rules; malformed and missing-status
   DTO regressions added.
6. **CLI history labels.** `isCurrentCheckpointRow` marks a stored row current
   only when the current recommendation is live (`suggested` non-null and
   `current_reason` null); everything else prints `(historical)`.
7. **Prose-only test removed** from `retro-skill.test.ts`; the failure guidance
   was reviewed by reading the skill. The command-order and env-prefix checks
   are structural and stay.
8. **Studio zero-data copy.** The empty state no longer calls a trace bar at
   zero "a confirmed win"; it describes observed use and insufficient data.

Out of scope and untouched, per the brief's parallel-work exclusion: `Shell.tsx`,
`ingest-splash.tsx`, `api.ingest` and their styles (#1140), and the standalone
Studio typecheck's three known retired-control errors.

## Round-3 correction (root, visual)

`TraceStrip` no longer computes `lastIsZero` or adds the automatic `is-win`
class: a last bar at zero is a window that measured nothing, and celebrating it
was the same false positive as the copy already fixed. The strip now renders a
constant `experiment-trace` class, and the only verdict styling left is the
human's - the locked-verdict accent still reaches the addressed bars through
`accent`. No CSS file and no excluded overlay file was touched. Two render
regressions (`renderToStaticMarkup`, the existing studio pattern) pin both
halves: a zero-opportunity window carries no win marker, and a locked `adopted`
verdict still emits `experiment-trace-addr accent-green`.

| Command | Result |
| --- | --- |
| `bun test apps/studio/src/components/experiments-section.test.ts`, output to `/tmp/final-trace-1134.log` | **exit 0** - 8 pass, 0 fail |

Per root's instruction this round ran the component tests only - no broad suites
and no typecheck.

## Verification (actual exit codes, no masked pipelines)

| Command | Result |
| --- | --- |
| FINAL affected behavioral suites (`improve` + `derive-checkpoints` + `derive-opportunities{,.identity}` + `improve-proposals` + `next-actions` + `improve-measurement-text` + `experiments-section`), output to `/tmp/final-behavioral-1134.log` | **exit 0** - 301 pass, 0 fail, 28 files |
| FINAL `bun run typecheck`, output to `/tmp/final-typecheck-1134.log` | **exit 0** |
| Round-1 sweep `bun test apps/axctl/src/ingest apps/axctl/src/dashboard apps/axctl/src/cli/commands` | exit 0 - 1841 pass, 0 fail, 230 files (pre-correction) |
| Round-1 `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bun test apps/axctl/src/ingest/stage/table-writes.test.ts apps/axctl/src/ingest/table-writes.behavior.test.ts` | 14 pass, 0 fail |
| `bun run check:no-node-fs` | exit 0 |
| `bun run check:timestamp-cast` / `check:raw-numeric-cast` / `check:record-select` / `check:table-coverage` / `check:cli-reference` | exit 0 |

Both FINAL commands wrote to a file and their exit status was captured directly
(`behavioral_exit=0`, `typecheck_exit=0`) - no pipe to `head`/`grep`/`tail`.
Root owns the full integration suite, the end-to-end cycle harness and the
browser checks.

Every database test uses the production DDL (`schema.duckdb.sql`,
`schema.sidecar.sql`) over temporary stores. Nothing on the named code path is
mocked: the checkpoint tests publish real DuckDB snapshots through
`withCacheWrite` and read a real SQLite sidecar. The only test-only seam is
`DeriveCheckpointsOpts.beforeWrite`, which exists to run a concurrent verdict
lock at the real transaction boundary the guard protects.

## Round-4 correction (root real-cycle verification): UTC timestamp projections

**The bug.** `CAST(ts AS VARCHAR)` projects a DuckDB TIMESTAMP as a zone-less
`2026-09-05 17:32:41.541`. The database side is UTC (the seam pins every
connection), but `new Date(...)` / `tsParam` then read that string as
HOST-LOCAL, so on this UTC+8 machine a correction at 17:32Z came back as
09:32Z. Root's cycle check caught it downstream of the round-2 install window:
the shifted `matched_at` fell before the recorded installation, the window
excluded it, and a real addressed opportunity reported as `no_opportunities`
(`/tmp/ax-improvement-cycle-check.log`).

**The fix.** A local `utcTs(column)` helper projects
`strftime(<col>, '%Y-%m-%dT%H:%M:%S.%gZ')` - DuckDB's millisecond specifier,
so the string is the unambiguous ISO `Z` form at the precision `Date` keeps.
Applied to all seven projections in this file: `later_fixed_by`, both `invoked`
lookups, the retro-skill `tool_call`, the hook `tool_call`, the
`hook_command_invocation` fires, and `friction_event`. `tsParam` and the shared
seam are untouched - a helper that cannot see the query has no business
guessing its zone.

**Cache token.** `OPPORTUNITY_VERSION` -> `utc-matched-at-v4`. Rows derived
before this carry a `matched_at` shifted by the host offset and cannot be
repaired in place, so a checkpoint reader treats them as needing derivation;
`eligible-install-v3` joins the superseded-token cases in the marker
regression.

**Regression.** `derive-opportunities.identity.test.ts` derives a real guidance
opportunity through the production DDL with `process.env.TZ = "Asia/Singapore"`
and asserts `matched_at` EXACTLY equals the seeded instant (an offset shift is
hours, not slack). Negative control run: with only the `friction_event`
projection reverted, that test fails `Expected "2026-09-05T17:37:55.541Z" /
Received "2026-09-05T09:37:55.541Z"` - the same eight-hour shift root reported
- and the file was restored byte-identically afterwards.

| Command | Result |
| --- | --- |
| `bun test derive-opportunities.identity + derive-opportunities + derive-checkpoints + table-writes.behavior`, output to `/tmp/final-utc-1134.log` | **exit 0** - 83 pass, 0 fail |
| Negative control (fix reverted), output to `/tmp/tz-negative.log` | exit 1 - the UTC regression fails as intended |
| Round-5 test-only precision: `bun test derive-opportunities.identity -t "keeps its instant"`, output to `/tmp/final-tzoffset-1134.log` | **exit 0** - 1 pass, 0 fail, 18 filtered |

**Round-5 (test-only).** The regression now asserts
`correctionAt.getTimezoneOffset() === -480` immediately after setting the zone,
so it proves the derivation really ran on a UTC+8 clock. Without it a runner
that ignores `TZ` would pass the exact-`matched_at` comparison vacuously - the
projection and the parse would simply agree on UTC. No production file changed
in this round.

No compiler check this round: the change is SQL text plus a string helper, and
no type changed.

## Round-6 correction (test isolation only): the timezone leak

**What root saw.** The combined suite ended 6847 pass / 14 skip with one
failure in the run-evidence SQL/TS parity case. Cause: `delete process.env.TZ`
does not put bun back on its original clock - the runtime keeps resolving the
last zone it was ASSIGNED - so the UTC regression left `Asia/Singapore` in
force for every later test in the process.

**Fix (test file only).** The case now captures
`Intl.DateTimeFormat().resolvedOptions().timeZone` and a FIXED-instant offset
probe before touching the zone. The `finally` ASSIGNS `previousTz ?? priorZone`
first - that assignment is what makes the runtime re-resolve - and only then
deletes the variable if it was originally absent, so the env keeps its original
shape. After the block the test asserts the effective zone, the probe's offset,
and `process.env.TZ` are all back to their prior values: this case mutates
process-wide state, so proving it hands that state back is part of its
contract. No production file touched, and no isolated child process was needed
because restoration is now proved in-test.

| Command | Result |
| --- | --- |
| `bun test derive-opportunities.identity + models/run-evidence-parity` (same process), output to `/tmp/final-isolation-1134.log` | **exit 0** - 22 pass, 0 fail |
| Negative control (old `delete`-only restore), output to `/tmp/isolation-negative.log` | exit 1 - `Expected "UTC" / Received "Asia/Singapore"`, the leak root reproduced |

The negative control also confirms the shape of the leak: `TZ` was originally
UNSET while the effective zone was `UTC`, which is exactly the case a bare
`delete` cannot restore - and the reason the restore assigns `priorZone` before
unsetting.

## Concerns / notes

- Behaviour change worth calling out at review: a hook experiment missing its
  `event_name` or marker now reports as `detector_unavailable` (silently skipped,
  rows cleared) rather than incrementing the opportunities stage's
  `artifactUnavailable` counter, which now covers only "nothing installed".
- `apps/studio/src/routes/improve.tsx` reads `latest_checkpoint.suggested` in two
  places and will now show `pending` where it previously showed a stale
  suggestion; correct under the new contract, but its copy was outside this
  chunk's named scope and was left alone.
- The `is-win` class is gone from the markup, so the `.is-win` rule in the
  shared stylesheet is now unreferenced by this component. The CSS was left
  untouched as instructed; removing the dead rule is a separate cleanup.
- Adjacent improvement not taken (one sentence, per the scope pin): the current
  recommendation could carry a machine-readable `measurement_status` on the
  experiment DTO instead of the string `current_reason`, which would let the
  studio drop its local reason-to-text table.
