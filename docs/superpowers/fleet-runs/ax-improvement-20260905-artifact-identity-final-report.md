# mbp/artifact-identity — chunk F02 (issue #1133)

**Status: DONE, with root's queued review corrections applied.** Commits `4cf3a5ea`
(initial) and `dc46407b` (review corrections), on
`fix/1133-fix-improve-measure-reconciled-artifact` (worktree
`.claude/worktrees/1133-fix`). Not pushed — root owns review and merge. F03 not
started.

## Plan (written before any code)

1. Export one real-effect vocabulary (`REAL_HOOK_EFFECTS`) beside `HookEffect`;
   reuse it in `derive-run-evidence` and the new hook detector.
2. Add pure, unit-tested matchers to `derive-opportunities.ts`
   (`installedArtifactPath`, `commandCarriesMarker`, `isCreditableHookInvocation`,
   `hookOpportunityAddressed`); delete the dead `hookBasenameFromArtifactPath`
   and `resolveGuidanceTargetPath`.
3. Wire the hook and guidance branches to the observed artifact identity.
4. Rebuild each selected experiment's `opportunity` rows inside the existing
   cache write.
5. Cover it with a producer-connected suite.

## What changed

| File | Change |
| --- | --- |
| `apps/axctl/src/ingest/transcripts.ts` | exports `REAL_HOOK_EFFECTS` next to `HookEffect` |
| `apps/axctl/src/ingest/derive-run-evidence.ts` | `policyDecisionSql` reuses that constant (string-identical SQL) |
| `apps/axctl/src/ingest/derive-opportunities.ts` | the F02 repair |
| `apps/axctl/src/ingest/derive-opportunities.test.ts` | pure matcher suites; dead-helper suites removed |
| `apps/axctl/src/ingest/derive-opportunities.identity.test.ts` | new producer-connected suite |

**Guidance.** Measures the recorded `experiment.artifact_path`, windowed from
`scaffolded_at`. A nonempty path AND an install time are both required. A bare
`CLAUDE.md` is never expanded to `~/.claude/CLAUDE.md`. The mtime indicator is
preserved as-is and documented as file activity, not improved behaviour.

**Hooks.** `artifact_path` stays the configuration file; the `.sh`-basename
requirement is gone. Identity is the complete `ax:<dedupe_sig>` marker parsed by
`parseHookCommandMarkers` and compared by full id — never a SQL substring, so a
prefix collision and a shell filename both fail to match. The configured event
name must match, the opportunity's session must match the invocation's session,
exact `tool_call` / `tool_call_id` correlation is preferred, and the ±1h window
survives only as the same-session fallback for fires with no call identity.
`progress_only` records and `no_op` / `unknown` / `allowed` effects get no
credit. A silent successful execution stays unobservable.

**Stale rows.** Every scanned experiment's `opportunity` rows are deleted (in
chunks of 200 ids) and re-inserted on the same write service under the same held
ingest lock. Unrelated experiments and every sidecar judgment are untouched. An
experiment whose installed artifact cannot be resolved has its rows cleared and
is counted in the new `artifactUnavailable` stat, which the stage summary reports
as "without installed-artifact evidence (run `ax improve lint` in the target
repo)".

## Tests

New suite `derive-opportunities.identity.test.ts` (11 cases) uses the production
`schema.duckdb.sql` through `publishCacheFixture`, a temporary SQLite sidecar,
the real `improve accept` + `improve lint` install path, and the real claude
transcript parser for every hook fire (blocked tool-result line, `hook_success`
attachment, `hook_progress` line). No seam on the code path under test is mocked.

- blocked fire recovered from tool-result text credits the failing call, end to end
- python, node and `bash -c` wrapper commands all credit
- a longer marker sharing the prefix does not credit
- only the call the fire names is credited, not its neighbour in the same session
- a fire in another session never credits this session's failure
- a fire on a different event name is not this hook's evidence
- progress-only and no-op records are not interventions
- an uninstalled hook reports unavailable evidence, not zero addressed
- two guidance experiments both naming `CLAUDE.md` resolve to their own recorded
  files (opposite results from mtime alone)
- an unreconciled guidance experiment reports unavailable evidence and reads no
  global file
- re-derive drops a stale row and preserves another experiment's row

Plus 10 new pure-matcher cases in `derive-opportunities.test.ts`.

### Gate results

- `bunx tsc --noEmit -p tsconfig.json` — clean (root config, includes tests)
- `bunx tsc --noEmit -p apps/axctl/tsconfig.json` — clean
- `bun test apps/axctl` — **4547 pass, 6 skip, 0 fail** (511 files, 307s)
- `check:no-node-fs`, `check:record-select`, `check:timestamp-cast`,
  `check:raw-numeric-cast`, `check:no-applayer-provide`, `check:table-coverage` — all OK

## Review corrections (second commit)

All seven findings from `/tmp/ax-1133-review-feedback.md` are applied.

**1. No parser dependency for four strings.** The vocabulary moved to
`packages/lib/src/shared/hook-effects.ts` (`REAL_HOOK_EFFECTS`, `RealHookEffect`,
`isRealHookEffect`) — a dependency-free module. `derive-run-evidence.ts` and
`derive-opportunities.ts` import it; neither imports `transcripts.ts` any more.
The parser keeps the coupling TYPE-only and *checked*: a `_RealHookEffectsAreHookEffects`
alias in `transcripts.ts` stops compiling if the shared list ever names a
non-`HookEffect`.

**2. Hook calls windowed on the install.** The failing-`tool_call` query now uses
`scaffolded_at`, matching the invocation read. A call that failed before the hook
existed was never its opportunity.

**3. A failed guidance stat is unavailable evidence.** `safeFileMtimeMs`
returning null no longer produces `was_addressed = false` rows. The experiment's
rows are cleared and `artifactUnavailable` is reported — a failed syscall must not
publish "the guidance was ignored".

**4. Atomic scoped replacement.** `DELETE` + `putMany` is gone. Each experiment is
replaced by ONE `MERGE` (`REPLACE_OPPORTUNITIES_SQL`), reusing root's verified SQL
shape from `/tmp/ax-opportunity-merge.ts` verbatim. `in_id` comes only from the
bound experiment id (rows carry none), the delete arm is bounded by
`target.in_id = ?`, an empty array clears just that experiment, and duplicate row
ids are rejected in application code before the statement. No `BEGIN`/`COMMIT`, no
service change, no global transaction on the shared connection.

**5. Cache version guard** (`opportunity-cache-version.ts`, per
`/tmp/ax-1134-cache-version.md`). The sentinel is deleted as the FIRST statement
of the derivation and re-stamped only after every selected replacement succeeds,
so a cache published mid-failure carries no success certificate. Declared as
`{ table: "ingest_file_state", mode: "bookkeep" }` on the stage. Constants sit in
their own small module so #1134's checkpoint read need not import the stage. No
new table, column, or service.

**6. Named invocations and unknown calls.** When `invocation.tool_call_id` exists,
the result is now `call.call_id !== null && invocation.tool_call_id === call.call_id`
— a named fire never falls through to the time window and credits a call of
unknown identity. The `tool_call` row-reference precedence is unchanged and pinned.

**7. Artifact type.** `safeFileMtimeMs` requires `info.type === "File"`. A
guidance path that became a directory has a fresh mtime whenever anything lands
inside it; that is filesystem noise, not artifact activity. Missing, unreadable
and non-file all mean unavailable, and the call-site comment now says so.

### Correction regressions

- a failure from before the install is not an opportunity
- a failed replacement preserves every previous row byte-for-byte (real DuckDB,
  a bad timestamp in a replacement that would otherwise have flipped and deleted rows)
- an empty replacement clears only the selected experiment
- a guidance stat failure clears the experiment's stale rows and reports unavailable
- a guidance path that became a directory does the same
- the sentinel is stamped by a complete pass and revoked by a later failed pass
  (row-id collision with another experiment), with that experiment's rows intact
- a named fire never credits a call with unknown identity; the row reference still
  wins over the provider id
- `buildOpportunityRows` carries no `in_id`
- `safeFileMtimeMs` returns null for a directory
- `table-writes.behavior.test.ts` gains an `opportunities` case asserting the only
  moved table is `ingest_file_state` and that the sentinel carries the current version

### Correction check results (actual exit codes)

| Command | Exit |
| --- | --- |
| `bunx tsc --noEmit -p apps/axctl/tsconfig.json` | 0 |
| `bun test .../derive-opportunities.identity.test.ts .../derive-opportunities.test.ts` (51 pass) | 0 |
| `bun test .../derive-opportunities.stage.test.ts` (with the above, 52 pass) | 0 |
| `bun test .../stage/table-writes.test.ts .../table-writes.behavior.test.ts` (14 pass) | 0 |
| `bun test` derive-run-evidence, run-evidence-parity, transcripts, derive-checkpoints, hook-block-text, markers, lint (110 pass) | 0 |
| `bun run check:no-node-fs` | 0 |
| `bun run check:record-select` | 0 |
| `bun run check:timestamp-cast` | 0 |
| `bun run check:raw-numeric-cast` | 0 |
| `bun run check:table-coverage` | 0 |

No full axctl suite was re-run — root owns that gate. The first commit's full-suite
result (4547 pass / 0 fail) is recorded below and predates these corrections.

## Concerns / notes for root

- **`artifactUnavailable` currently surfaces only in the stage stats/summary.**
  The user-facing "measurement unavailable, run lint" reason belongs to the F03
  checkpoint/verdict surfaces; no checkpoint code was touched here.
- **Adjacent improvement, not taken:** `ActiveExperimentRow.guidance_payload` is
  now unread by the derive path and could be dropped from the read model, but
  F03 will likely want `file_target` for its reason text, so it stays.
- **Per-experiment atomicity only.** Each replacement is one atomic statement;
  a loop over several experiments is not one atomic batch. That is sufficient
  while each experiment is an independent derived result, and it is what the
  verified prototype establishes — nothing here claims cross-experiment or
  cross-connection atomicity.
- **The sentinel proves algorithm compatibility, not freshness.** It says the
  published rows came from the corrected rules. It says nothing about whether an
  artifact worked. #1134 owns the checkpoint-side read.
- A `task_emitted` (accepted, never linted) experiment is still scanned; it lands
  in the unavailable-evidence branch rather than being excluded up front, since
  the lifecycle-status gate is F03's.

## Signal

Fleetboard authentication unavailable per instructions; no `fleetctl` call, no
phone alert. Lifecycle line appended to
`/tmp/fleet-ax-improvement-20260905.signals`.
