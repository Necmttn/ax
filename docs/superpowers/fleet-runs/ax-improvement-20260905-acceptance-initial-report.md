# mbp/acceptance - fix(improve): recover task publication after accepted proposal commit

Issue: https://github.com/Necmttn/ax/issues/1129
Worktree: /Users/necmttn/Projects/ax/.claude/worktrees/1129-fix

## Plan (written before code)

Problem: `acceptProposal` commits the accepted proposal + experiment row, then renames
the staged temp file into `.ax/tasks/<sig>.md`. If the rename fails, durable state says
"accepted" but no brief exists, and a retry hits `wrong_status`.

Fix: make publication two-phase and give it a durable transient state.

1. `lifecycle.ts` - add `EXPERIMENT_STATUS_PUBLISHING`. `planAcceptCandidate` accepts the
   stored experiment and returns `resume_publication` when the proposal is accepted, the
   experiment is `publishing`, it holds a `task_path`, and no verdict is locked.
   Tests: `apps/axctl/src/improve/lifecycle.test.ts`.
2. `actions.ts` - commit the experiment as `publishing`, rename, then finalize the status
   to `task_emitted` with a guarded UPDATE. On `resume_publication`, reuse the stored
   experiment id + task path, never overwrite an existing brief, and finish the status.
   Tests: `apps/axctl/src/improve/agent-accept.test.ts`.
3. Surfaces - DDL status comment, dashboard `ExperimentStatus` union, one CLI line.

## Result

(filled in below)

## Result: DONE

Commit: `38bcb9add71a2902681168fb1db86d6b9091fd08`
Branch: `fix/1129-fix-improve-recover-task-publication` (not pushed - root owns review and merge)

### What changed

- `apps/axctl/src/improve/lifecycle.ts` - new `EXPERIMENT_STATUS_PUBLISHING`,
  `isInterruptedPublication`, and a `resume_publication` plan status.
- `apps/axctl/src/improve/actions.ts` - three-phase publication (commit as
  `publishing` -> rename -> finish to `task_emitted`) and the resume path.
- `packages/schema/src/schema.sidecar.sql` - `publishing` documented on
  `experiment.status`. No DDL change: the column is free text.
- `packages/lib/src/shared/dashboard-types.ts` - `publishing` in the DTO union.
- `apps/axctl/src/cli/commands/improve.ts` - prints the recovery message.

### Durable state

`experiment.status = 'publishing'` plus `experiment.task_path` is the durable
difference between an interrupted publication and a completed acceptance. The
finishing UPDATE carries `AND status = 'publishing'`, so a retired or
verdict-locked experiment is never revived, and a second retry finds nothing to
finish and answers `wrong_status` as before.

### Tests

`bun test apps/axctl/src/improve/` - 122 pass, 0 fail (18 files).
Six new behavioral tests in `agent-accept.test.ts`, one in `lifecycle.test.ts`:

- publication failure after the commit leaves `publishing` + the intended path
- process-style retry finishes the brief, keeps the experiment id and path, and
  leaves no `.tmp.` residue
- repeated retry answers `wrong_status` and does not rewrite the brief
- an existing brief is never overwritten
- a verdict-locked experiment is not revived
- a retry that asks for `--auto-scaffold` still finishes the brief
- the pure plan resumes only for an interrupted publication

No mocks. The interruption is real: a directory sits on the task path, so the
staged write and the SQLite commit both succeed and only the rename fails. The
sidecar is a temporary SQLite file and every path is under a temp dir. The
existing database-failure test (SQLite trigger) and the scaffold + safety tests
still pass unchanged.

### Gates

- `bun run typecheck` - exit 0
- `bunx tsc --noEmit -p tsconfig.json` - 0 errors (it caught a narrowing error
  that `bun run typecheck` did not)
- `bun run check:no-node-fs`, `check:record-select`, `check:timestamp-cast`,
  `check:raw-numeric-cast`, `check:no-applayer-provide`, `check:table-coverage` -
  all pass
- `bun test apps/axctl/src/improve apps/axctl/src/cli/commands` - 249 pass, 0 fail
- `bun test packages/schema apps/axctl/src/dashboard/contract` - 1 flake:
  `dashboard/contract/usage.test.ts` timed out in a `beforeEach` under parallel
  load. It passes alone (5 pass) and touches DuckDB, not the sidecar.

### Concerns

1. `ax improve verdict-pending` lists an experiment whose status is
   `publishing`, because it filters on `locked_verdict IS NULL AND status !=
   'retired'`. An interrupted publication is genuinely pending, so I left it.
2. `ax improve lint` reconciles only `task_emitted` rows, so a `publishing` row
   is invisible to the stale-task scan until an accept retry finishes it.
3. Adjacent improvement, not done (scope pin): a `publishing` row older than a
   few minutes is a repair the CLI could offer without a retry - for example an
   `ax improve lint` rule that finishes or reports it.
