# mbp/artifact-identity — chunk F02 (issue #1133)

**Status: DONE.** Commit `4cf3a5ea` on `fix/1133-fix-improve-measure-reconciled-artifact`
(worktree `.claude/worktrees/1133-fix`). Not pushed — root owns review and merge.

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

## Concerns / notes for root

- **Hook opportunity window is still `experiment.created_at`**, only the
  invocation read moved to `scaffolded_at`. Moving the opportunity interval to
  the install time is F03's "use installation time for the session threshold and
  opportunity interval" and needs the shared eligibility helper, so it is left to
  #1134 as briefed.
- **`artifactUnavailable` currently surfaces only in the stage stats/summary.**
  The user-facing "measurement unavailable, run lint" reason belongs to the F03
  checkpoint/verdict surfaces; no checkpoint code was touched here.
- **Adjacent improvement, not taken:** `ActiveExperimentRow.guidance_payload` is
  now unread by the derive path and could be dropped from the read model, but
  F03 will likely want `file_target` for its reason text, so it stays.
- A `task_emitted` (accepted, never linted) experiment is still scanned; it lands
  in the unavailable-evidence branch rather than being excluded up front, since
  the lifecycle-status gate is F03's.

## Signal

Fleetboard authentication unavailable per instructions; no `fleetctl` call, no
phone alert. Lifecycle line appended to
`/tmp/fleet-ax-improvement-20260905.signals`.
