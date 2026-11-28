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

Commits: `38bcb9add71a2902681168fb1db86d6b9091fd08` (fix), `7da06444f0805eb7095e3cc56c7cb4a7a4dfc245` (review v1), `914a8629591a9ea586b37fd52e2a5a3c9a89643d` (review v2), `2926455fffc70aad9ba42addcf46bcf7cea17f8e` (review v3), `0c45bc908150038220bde5595931332cc3cdd4bc` (review v4), `f97b7389ff9282f901648f568794d56c16fca47e` (review v5, test only)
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
finishing UPDATE carries `AND status = 'publishing'`, so a retired experiment is
never revived, and a second retry finds nothing to finish and answers
`wrong_status` as before.

> **Retracted, and corrected in `914a8629`.** This paragraph
> also claimed the status test kept a VERDICT-LOCKED experiment from moving. That
> was wrong: a locked row can still read `publishing`, so the update matched it
> and reported a completed publication. The guard is now
> `AND status = 'publishing' AND locked_verdict IS NULL`. The inference failed
> because I read `locked_verdict` once, in the plan, and assumed the value could
> not change before the update - the whole point of this issue is that the two
> steps are not one transaction.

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

---

## Root review corrections (second commit)

Root rejected two things in `38bcb9ad`. Both are corrected.

### Correction 1 - staging files are owned, never swept by pattern

`sweepStagedTasks` deleted every `<sig>.md.tmp.*` sibling, so a recovery could
delete the in-progress staging file of a concurrent attempt. It is deleted, and
nothing deletes a staging file by pattern any more.

Each attempt now stages to `<taskPath>.<pid>.<uuid>.tmp` - the same naming
discipline `@ax/lib/staged-rename` uses, because a pid alone is not unique inside
one process. `Effect.ensuring` removes exactly that one path on every exit path:
success, typed failure, defect, interruption. An attempt can therefore prove it
owns the file it deletes.

Consequence, stated plainly: a staging file from a process that was KILLED
mid-publish is left on disk. No survivor can prove ownership of it, so no
survivor touches it. That is the tradeoff root asked for.

### Correction 2 - recovery publishes exclusively, never replaces

The resume path did `stat` and then `rename`. A file appearing in that window
was destroyed. Both calls are gone.

Recovery now stages the brief and publishes with `FileSystem.link`, which creates
the target only if nothing is there and fails with `AlreadyExists` otherwise.
There is no probe before it: the exclusive create IS the check, so there is no
window. On `AlreadyExists` the recovery keeps whatever is on disk, finishes the
experiment, and reports `kept the existing brief`.

`force` and the replacing `rename` are preserved for the FIRST accept only,
where the caller already authorized replacement (`publishTaskBrief`'s `replace`
flag, set from `resumed === null`).

`isAlreadyExists` was added beside the existing `isNotFound` in
`packages/lib/src/shared/fs-error.ts`.

### New tests

- `two concurrent recoveries publish one brief and lose no files` - two parallel
  attempts; exactly one brief on disk, both attempts either publish or keep,
  neither fails, no staging residue, experiment ends `task_emitted`.
- `keeps a user file that appears while the recovery is staging its brief` - the
  operator's write races the recovery; the file on disk is whole (never mixed or
  truncated) whichever wins.
- `never replaces a user file sitting on the task path` - strengthened: asserts
  the `kept the existing brief` outcome and byte-identical content.
- Staging assertions now match the owned name shape (`<sig>.md.*.tmp`) through a
  shared `stagingFiles` helper.

Mutation check that the exclusive publish is really under test: forcing
`replace: true` on the resume path makes `never replaces a user file sitting on
the task path` fail (18 pass / 1 fail). Restored, 19 pass.

## Verification - actual exit codes

Each command was run without a trailing pipe and its exit status captured
directly.

| Command | Exit | Notes |
| --- | --- | --- |
| `bun run typecheck` (root) | **0** | log `/tmp/v-typecheck.log` |
| `bunx tsc --noEmit -p tsconfig.json` | **0** | 0 `error TS` lines; catches test files |
| `apps/studio` `bun run typecheck` | **2** | 3 errors, ALL pre-existing - see below |
| `bun test apps/axctl/src/improve/` | **0** | 124 pass, 0 fail |
| `bun test packages/lib/src/sqlite` | **0** | 56 pass, 0 fail |
| `bun test packages/lib/src/shared` | **0** | 278 pass, 0 fail |
| `bun test apps/axctl/src/cli/commands` | **1** | 127 pass, 0 fail - pre-existing, see below |
| `bun run check:no-node-fs` | **0** | |
| `bun run check:record-select` | **0** | |
| `bun run check:timestamp-cast` | **0** | |
| `bun run check:raw-numeric-cast` | **0** | |
| `bun run check:no-applayer-provide` | **0** | |
| `bun run check:table-coverage` | **0** | |

My earlier report cited `tail` output as proof. That was wrong: `tail` returns 0
whatever the compiler did. Every row above is the command's own status.

### Studio typecheck, exit 2

The root tsconfig excludes `apps/studio/**`, and this change edits the shared
`ExperimentStatus`, so Studio was checked separately. It exits 2 with three
errors:

```
src/api.ts(548,22): error TS2339: Property 'live' does not exist on type ...
src/components/ingest-splash.tsx(118,30): error TS18046: 'res' is of type 'unknown'.
src/components/ingest-splash.tsx(119,26): error TS18046: 'res' is of type 'unknown'.
```

They are pre-existing and unrelated. Proof: reverting only
`packages/lib/src/shared/dashboard-types.ts` to its 455dff0a version and
re-running gives exit 2 with a byte-identical error set (`diff` of the two error
lists is empty). Studio's one consumer,
`apps/studio/src/routes/improve.tsx:284`, types the prop as
`ExperimentStatus | string` and falls through to the `review` badge for any
status it does not name, so `publishing` renders without a code change.

### cli/commands suite, exit 1

`bun test apps/axctl/src/cli/commands` reports 127 pass / 0 fail and still exits
1. Isolated by running each file: only
`apps/axctl/src/cli/commands/otlpd.test.ts` exits nonzero (2 pass, 0 fail), and
it does so at base commit 455dff0a with my `cli/commands/improve.ts` change
reverted. Pre-existing, unrelated to this issue, not fixed here (scope).

## Concerns after corrections

1. A killed process leaves its staging file behind, by design (correction 1).
2. `ax improve verdict-pending` lists a `publishing` experiment; that state is
   genuinely pending, so it stays.
3. `ax improve lint` reconciles only `task_emitted` rows, so a `publishing` row
   is invisible to the stale-task scan until an accept retry finishes it.
4. Adjacent improvement, not done (scope pin): give `@ax/lib/staged-rename` an
   exclusive mode and fold `publishTaskBrief` into it - that changes a signature
   the snapshot and dylib publishers depend on, so it is its own change.

---

## Root review corrections v2 (third commit)

Root's second review required three corrections. All three are in.

### Correction 3 - `AlreadyExists` is not proof of a brief

`link` refuses a DIRECTORY and a DANGLING SYMLINK with the same `EEXIST` a real
brief produces, and the recovery treated all three as "a brief is already
there": it kept the directory AND finalized the experiment to `task_emitted`, so
an unusable path read as a finished publication.

`keepUsableDestination` now validates the destination AFTER the refusal, which
is safe exactly because the exclusive create already failed - whatever is there
was not put there by this attempt, and is left as found. `stat` FOLLOWS symlinks,
so a symlink resolving to a regular file is a brief the operator chose to keep,
while a dangling symlink reports `NotFound` and a directory reports its own type.
A regular file yields `kept_existing`; anything else re-raises the
`AlreadyExists` failure, so publication stays unfinished and the experiment stays
`publishing` for a later retry.

### Correction 4 - the final update is guarded by `locked_verdict IS NULL`

`AND status = 'publishing'` alone did not stop a verdict-locked row from being
moved: a locked row can still read `publishing`, because the lock can land
between the plan read and the update. The update now carries
`AND status = 'publishing' AND locked_verdict IS NULL`.

A no-op update is ambiguous, so `finishPublication` re-reads the row and
separates the two causes: another attempt already finished the publication
(complete -> `ok`), or the row is locked/retired/gone (incomplete). The
incomplete case returns `verdict_locked` (or `wrong_status`) with the brief left
in place, never `ok`.

> **Retracted, and corrected in `2926455f`.** The re-read as shipped in
> `914a8629` did NOT do what this paragraph says. It read
> `if (row.status !== 'publishing') return { finished: true }`, so a row another
> actor had RETIRED or REGRESSED was reported as a completed publication, and a
> non-null `locked_verdict` on such a row was never even read. The report
> described the intent; the code tested the negation of one status. See
> "Correction 6" below for the actual behaviour. `ax improve accept` grew a `verdict_locked` branch so the
CLI cannot print "task emitted" for it; the dashboard contract already mapped
`verdict_locked` to a `ConflictError`.

The earlier claim that the status test alone was sufficient is retracted in place
above, under "Durable state".

### Correction 5 - replacement needs explicit force, not a stale probe

`replace` was `resumed === null`, so an ORDINARY first accept still published by
`rename`. The absent-path probe that authorized it runs before the render, the
staging write and the DB commit, so a file appearing in that window was
destroyed. It is now `resumed === null && opts.force === true`: only the
operator's explicit `force` authorizes a replacement, and every other publish -
ordinary first accept included - is exclusive and keeps what it finds. `force`
still replaces, and the directory-induced failure test (which passes `force`)
is unchanged and still passing.

### New regressions

- `keeps a directory on the task path and leaves the publication unfinished` -
  the directory and its child survive, the experiment stays `publishing`, the
  proposal stays `accepted`.
- `keeps a dangling symlink on the task path and leaves the publication
  unfinished` - the link survives pointing at its original target, nothing is
  written through it.
- `does not report a completed publication for a verdict-locked experiment` - a
  SQLite trigger locks the row inside the accept transaction, which is the real
  race; result is `verdict_locked`, the brief is on disk, the row stays
  `publishing` with `locked_verdict='adopted'`.
- `an ordinary first accept never replaces a path its probe could not see` -
  `exists` follows a dangling symlink and reports the path free, `link` does not;
  the symlink survives.
- `two concurrent first accepts publish one brief and keep the other` - a regular
  file appearing after the loser's probe is kept, not overwritten.
- `an explicit force still replaces an existing brief` - the preserved authority.

### Mutation checks (each guard is really under test)

| Mutation | Result |
| --- | --- |
| `AlreadyExists` always accepted as a brief | 22 pass / **3 fail** (directory, dangling symlink, probe-blind first accept) |
| drop `AND locked_verdict IS NULL` | 24 pass / **1 fail** (verdict-locked regression) |
| `replace: resumed === null` (v2 behaviour) | 24 pass / **1 fail** (probe-blind first accept) |
| restored | **25 pass / 0 fail** |

## Verification v2 - actual exit codes

Run without trailing pipes; status captured directly from the command.

| Command | Exit | Notes |
| --- | --- | --- |
| `bun test apps/axctl/src/improve/` | **0** | 130 pass, 0 fail |
| `bun test apps/axctl/src/improve/agent-accept.test.ts` | **0** | 25 pass, 0 fail |
| `bun test packages/lib/src/shared` | **0** | 278 pass, 0 fail |
| `bun test apps/axctl/src/dashboard/contract/skills-improve.test.ts` | **0** | 8 pass, 0 fail |
| `bun test apps/axctl/src/cli/commands` | **1** | 127 pass, 0 fail - pre-existing, isolated to `otlpd.test.ts` by a per-file scan; not fixed (out of scope) |
| `bun run typecheck` (root) | **0** | |
| `bunx tsc --noEmit -p tsconfig.json` | **0** | 0 `error TS` lines |
| `apps/studio` `bun run typecheck` | **2** | 3 errors, byte-identical to the 455dff0a baseline error set; not fixed (out of scope) |
| `bun run check:no-node-fs` | **0** | |
| `bun run check:record-select` | **0** | |
| `bun run check:timestamp-cast` | **0** | |
| `bun run check:raw-numeric-cast` | **0** | |
| `bun run check:no-applayer-provide` | **0** | |
| `bun run check:table-coverage` | **0** | |

## Concerns after v2 corrections

1. A killed process leaves its own staging file behind, by design - no survivor
   can prove ownership of it.
2. A first accept that loses the exclusive publish still committed its accept in
   phase 1, so it finishes the experiment against the file it kept rather than
   the brief it rendered. The path holds a readable brief and the durable state
   matches it; the alternative (leave `publishing`, report failure) needs one
   extra retry for the same end state.
3. `ax improve verdict-pending` lists a `publishing` experiment; that state is
   genuinely pending, so it stays.
4. `ax improve lint` reconciles only `task_emitted` rows, so a `publishing` row
   is invisible to the stale-task scan until an accept retry finishes it.
5. Adjacent improvement, not done (scope pin): give `@ax/lib/staged-rename` an
   exclusive mode and fold `publishTaskBrief` into it - that changes a signature
   the snapshot and dylib publishers depend on, so it is its own change.

---

## Root review corrections v3 (`2926455f`)

Root found one state-handling defect and added one phase-one concurrency
correction. Both are in.

### Correction 6 - lock first, then an allowlist of published states

`finishPublication` decided a no-op update with
`if (row.status !== 'publishing') return { finished: true }`. Two things were
wrong with it, and REPORT.md described the intent rather than that line:

- "not publishing any more" is not "published". A row another actor RETIRED or
  REGRESSED satisfied the test and was reported as a completed publication.
- A non-null `locked_verdict` on such a row was never read at all, so the lock
  protection this issue added was bypassed for exactly the rows most likely to
  carry one.

The order is now fixed and is the contract:

1. `locked_verdict` first. A judged row is never claimed as this attempt's
   completed publication, whatever its status says. The reason string carries the
   status too (`verdict already locked: adopted (status=task_emitted)`), so a
   locked row that another attempt HAD published still reports what is on record.
2. Then `PUBLISHED_EXPERIMENT_STATUSES`, an allowlist: `task_emitted`, plus
   `scaffolded` because a concurrent `ax improve lint` reconcile legitimately
   moves a published row there. Everything else - `publishing`, `retired`,
   `regressed`, and anything a later release adds - returns `wrong_status`.

### Correction 7 - phase one is gated inside its transaction

`saveAcceptedExperiment` updated the proposal unconditionally and UPSERTED the
experiment with `locked_verdict: null`. A stale first accept could therefore
re-stamp a rejected proposal back to `accepted`, and overwrite a finished,
verdict-locked experiment back to `publishing` with the verdict erased.

It is now `claimAcceptedExperiment`, and both writes are gated in ONE
transaction: `UPDATE proposal ... WHERE id = ? AND status = 'open'` and
`INSERT INTO experiment ... ON CONFLICT (id) DO NOTHING`. Losing either gate
fails the transaction, so SQLite rolls the whole phase back - the proposal is
never left claimed by an attempt that could not create its experiment - and the
failure (`AcceptRaceLostError`) aborts the publication while the brief is still
only a staging file. Nothing reaches the task path, and the caller returns
`wrong_status`. Both scaffold paths take the same gate; their stub stays on disk
(as before) but the decision is not reversed.

### New regressions

Real SQLite triggers move the row inside the accept transaction, so these are
genuine concurrent state changes, not mocks:

- `does not report a completed publication when the experiment goes retired`
- `... goes regressed`
- `... goes retired_locked` (retired AND `locked_verdict='no_longer_needed'`)
- `... goes regressed_locked` (regressed AND `locked_verdict='regressed'`)
  The first two report `wrong_status` with "not published"; the locked two report
  `verdict_locked`, proving the lock is read BEFORE the status. All four leave the
  row in the state the other actor set and leave the published brief in place.
- `treats a concurrent lint reconcile to scaffolded as published` - the one
  intentionally supported non-`task_emitted` success.
- `a stale first accept never overwrites a finished, verdict-locked experiment` -
  the transaction-boundary case: a proposal still reading `open` whose experiment
  is already `task_emitted` + `locked_verdict='adopted'`. The accept returns
  `wrong_status`, the verdict and `created_at` survive, no brief is written, and
  the proposal is still `open`, which is what proves the phase rolled back rather
  than half-applying.
- `two concurrent first accepts publish one brief and keep the other` -
  strengthened to exactly one `ok` and exactly one `wrong_status`.

### Mutation checks

| Mutation | Result |
| --- | --- |
| restore `if (row.status !== 'publishing') return finished` (the 914a8629 defect) | 27 pass / **4 fail** (all four retired/regressed regressions) |
| phase one unconditional again (ungated proposal UPDATE + experiment upsert) | 29 pass / **2 fail** (concurrent first accepts, stale first accept) |
| restored | **31 pass / 0 fail** |

## Verification v3 - actual exit codes

Focused on the changed concern only, per root's instruction; the broad gates from
v2 were not repeated.

| Command | Exit | Notes |
| --- | --- | --- |
| `bun test apps/axctl/src/improve/` | **0** | 136 pass, 0 fail |
| `bun test apps/axctl/src/improve/agent-accept.test.ts` | **0** | 31 pass, 0 fail |
| `bun test apps/axctl/src/dashboard/contract/skills-improve.test.ts` | **0** | 8 pass, 0 fail - the accept-status map consumes these results |
| `bun run typecheck` (root) | **0** | new `AcceptRaceLostError` + changed signatures |
| `bunx tsc --noEmit -p tsconfig.json` | **0** | 0 `error TS` lines |

## Concerns after v3 corrections

1. A locked row that another attempt HAD published reports `verdict_locked`
   rather than `ok`. That is the conservative direction root asked for (lock
   before status); the reason string names the real status so the operator is not
   misled.
2. The scaffold paths still write their stub before the phase-one claim, so a
   lost race leaves a stub on disk with no experiment row. That ordering predates
   this issue and changing it is not in scope; the DB decision is now correct.
3. Earlier concerns 1-5 from v2 stand unchanged.

---

## Root review correction v4 (`0c45bc90`)

Root read the production DDL and narrowed the remaining issue. The narrowing is
right: `experiment` is UNIQUE on `id` AND on `proposal`
(`experiment_proposal_uq`, schema.sidecar.sql:175), so the winner's row already
survives a stale accept whatever id it carries. The transaction did not need a
redesign. What was wrong was the CLASSIFICATION of the second conflict.

### Correction 8 - classify either unique conflict as a lost race

`INSERT INTO experiment ... ON CONFLICT (id) DO NOTHING` named a conflict target,
so it only absorbed an `id` collision. When the winner's row was stored under a
DIFFERENT id - `ax retro emit`'s registration and an accept derive ids their own
way - the insert hit `experiment_proposal_uq` instead, which the clause did not
cover, and SQLite raised `UNIQUE constraint failed: experiment.proposal`. A lost
race surfaced as a raw database fault rather than a `wrong_status` result.

The target is dropped: `ON CONFLICT DO NOTHING`. Either unique conflict now
yields `created === 0`, which is the same answer - somebody else owns this
proposal's experiment - and raises `AcceptRaceLostError`. The error message names
the PROPOSAL rather than this attempt's id, because the row that won may not
carry that id. Nothing else about the transaction changed.

### New regression

`a first accept loses to a winner experiment stored under a different id` seeds a
proposal that is still `open` whose experiment lives under `winner-experiment-row`
(asserted different from `stableId("experiment", [proposal])`) with
`locked_verdict='adopted'`, a `task_path` of its own, and a checkpoint carrying
the user's verdict. The accept must lose, and the test proves the full contract:

- result is `wrong_status`, not a raised database error;
- the winner row is unchanged - id, `status`, `locked_verdict`, `created_at`,
  `task_path`;
- its checkpoint survives with `user_verdict='adopted'`;
- the proposal is STILL `open`, which is what proves the phase rolled back whole;
- no task file was published at the accept's own path;
- this attempt's staging file is gone.

Written first: against the `(id)` target it failed with
`error: UNIQUE constraint failed: experiment.proposal`, which is the defect
itself. Mutation check: restoring `ON CONFLICT (id)` fails exactly this test
(31 pass / 1 fail); restored, 32 pass / 0 fail.

## Verification v4 - actual exit codes

| Command | Exit | Notes |
| --- | --- | --- |
| `bun test apps/axctl/src/improve/agent-accept.test.ts` | **0** | 32 pass, 0 fail |
| `bun test apps/axctl/src/improve/` | **0** | 137 pass, 0 fail |

Compiler checks were NOT repeated, per root's instruction to rerun them only for
a new type concern. This correction changed a SQL string literal, an error
message string, and comments; no signature, no type, and no export changed. The
v3 run of `bun run typecheck` (exit 0) and `bunx tsc --noEmit -p tsconfig.json`
(exit 0) therefore still describes this tree's types.

---

## Root review correction v5 (`f97b7389`) - test only

Root is right, and this one was mine to get wrong twice. In v3 I tightened
`two concurrent first accepts publish one brief and keep the other` to demand
exactly one `ok` and exactly one `wrong_status`. Nothing synchronises the two
plan reads, so that pinned an interleaving the test cannot force.

### Correction 9 - the unsynchronized race asserts only what always holds

The second caller's answer depends on WHEN it looked, and four answers are all
correct:

| What the second caller read | Correct result |
| --- | --- |
| the proposal still `open` | its phase-one gate loses -> `wrong_status` |
| the claim mid-flight (`accepted` + `publishing` + a task path, no verdict) | a legitimate resume -> `ok` |
| the finished row | `wrong_status` |
| its exists probe saw the published file | `scaffold_exists` |

The allowed set is restored to `ok | wrong_status | scaffold_exists` with at
least one `ok`, and the reasoning is written into the test so it is not
"tightened" again. I chose the restored-outcomes option over adding a read
barrier because a barrier would exist only to serve the assertion, and the
losing-claim behaviour is already proved deterministically elsewhere: `a stale
first accept never overwrites a finished, verdict-locked experiment` and `a first
accept loses to a winner experiment stored under a different id` CONSTRUCT the
state instead of racing for it, and those two tests own that assertion.

The observable guarantees are asserted, and are stronger than before:

- exactly one `<sig>.md`, and it is a regular file;
- it holds ONE brief - the `# ax task: <sig> (form=guidance)` heading appears
  exactly once, so a second copy concatenated onto the first would fail. (My
  first attempt counted the ax marker instead; that appears three times in one
  rendered brief, and the assertion failed for that reason alone. Anchor
  corrected.)
- no staging litter from either attempt;
- durable state is published: experiment `task_emitted`, proposal `accepted`.

No production code changed in this commit.

## Verification v5 - actual exit codes

| Command | Exit | Notes |
| --- | --- | --- |
| `bun test apps/axctl/src/improve/agent-accept.test.ts` | **0** | 32 pass, 0 fail |
| same, `-t "two concurrent first accepts"`, 8 consecutive runs | **0** each | 1 pass / 0 fail every run |

Only the focused acceptance suite was run, per root's instruction. `git diff
--stat` for this commit is one file, `apps/axctl/src/improve/agent-accept.test.ts`
(+29 / -7): no production file is touched, so no compiler or gate run is implied.
