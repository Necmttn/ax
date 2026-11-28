# Review - ax improvement wave 1 (base 455dff0a)

Reviewer: Claude Opus 5. Date: 2026-09-06. Review only; no source was edited.

## Method

For each worktree I read BRIEF.md and REPORT.md, read the full diff against
455dff0a, read the surrounding production code and DDL, ran the focused suites,
ran the CI-form typecheck (`bunx tsc --noEmit -p tsconfig.json`), and ran the
repo verify gates.

| Worktree | Commit | tsc errors | check:no-node-fs | check:timestamp-cast | check:raw-numeric-cast |
|---|---|---|---|---|---|
| 1128-fix | 5c268225 | 0 | OK | OK | OK |
| 1130-fix | 65709f10 | 0 | OK | OK | OK |
| 1131-fix | 243e4d15 | 0 | OK | OK | OK |

---

## Issue #1128 - checkpoint session count

Files: `apps/axctl/src/ingest/derive-checkpoints.ts`,
`apps/axctl/src/ingest/derive-checkpoints.test.ts`

### Verdict: REQUIRED CORRECTION (one item)

### The fix is correct

`derive-checkpoints.ts:140` now reads `session.started_at`.
`packages/schema/src/schema.duckdb.sql:212` declares `started_at`; there is no
`created_at` column on `session`. The old query could only ever throw a binder
error, so `ax improve checkpoint` was fully broken. The old test hid this
because it built a private two-column schema. The new test imports the real
`schema.duckdb.sql`, so the fixture can no longer drift from production.
Reuse is correct: the change is one column name, plus real-DDL test fixtures.
No new abstraction.

### F1128-1 (HIGH, required) - the new integration test flakes at its timeout

`apps/axctl/src/ingest/derive-checkpoints.test.ts:104`

The whole scenario is one `dtest` with no explicit timeout, so it takes the
default `REAL_DUCKDB_TEST_TIMEOUT_MS = 30_000`
(`packages/lib/src/testing/duckdb-dylib.ts:38`). The body publishes the full
production DDL 11 times and runs `deriveCheckpoints` 17 times.

Measured on an idle developer machine, 4 runs:

- run 1 (whole file): 15 pass, 27.91 s
- run 2 (`-t "production DDL"`): FAIL, `timed out after 30000ms` (30000.83 ms)
- run 3 (whole file): FAIL, `timed out after 30000ms` (30001.30 ms), 34.53 s
- run 4 (whole file): 15 pass, 16.57 s

That is 2 failures in 4 runs, on hardware faster than a shared CI runner. This
will flake the repo test gate.

Correction: pass an explicit timeout to `dtest` (the third argument accepts a
number), and preferably split the loop at line 187 into `test.each` cases so a
failing threshold is named and each case gets its own budget.

### F1128-2 (MEDIUM, follow-up, out of chunk scope) - exposure counts subagent sessions

`apps/axctl/src/ingest/derive-checkpoints.ts:140`

`session` holds one row per conversation, top level AND subagent
(`schema.duckdb.sql:203`). The query counts every row. A user who dispatches
subagents heavily crosses +3s / +10s / +30s far sooner than "3 of my own
sessions", so the verdict rides a different quantity than the module header
describes. This is the first release in which the query can run at all, so the
effect is new in practice even though the SQL shape is old.

The brief said not to change verdict semantics in this chunk, so do not fix it
here. File a follow-up.

### F1128-3 (LOW) - one monolithic case

`derive-checkpoints.test.ts:178-187`. The seven threshold cases, the
idempotency check and the force check all live in one test body. A failure at
case 5 reports only the file. `test.each` would give per-case names and would
also solve F1128-1.

---

## Issue #1130 - generated skill metadata

Files: `apps/axctl/src/improve/skill-scaffold.ts`,
`apps/axctl/src/improve/skill-scaffold.test.ts`,
`apps/axctl/src/ingest/skills.ts`

### Verdict: NO REQUIRED CORRECTIONS

### The fix is correct

`skill-scaffold.ts:63` replaces raw interpolation with `stringify` from `yaml`,
the same library the real parser uses (`ingest/skills.ts:14`). Reuse is right;
no hand-rolled quoting.

`skill-scaffold.ts:87-93` rejects a title whose kebab form is empty, before any
filesystem call. That closes the real damage path: with an empty name,
`skillScaffoldDir` returned `baseDir` itself, so `force: true` overwrote
`baseDir/SKILL.md`. The test at line 67 proves the pre-existing file survives.

Error handling reuses the established contract. I verified in this worktree's
`effect@4.0.0-beta.78` that `PlatformError.badArgument(...)` carries
`_tag: "PlatformError"`, so `Effect.catchTag("PlatformError", ...)` at
`improve/actions.ts:91` catches it and the accept path degrades to a result
object instead of crashing.

Test boundary is real: the test parses the generated file with the actual
`parseSkillFile`, and additionally with strict `yaml.parse`, because the real
parser is deliberately tolerant of bad YAML and would hide the bug on its own.
Exporting `parseSkillFile` (`ingest/skills.ts:96`) is the minimum change needed
for that, and is acceptable.

Focused runs: `apps/axctl/src/improve` + `ingest/skills.test.ts` - 129 pass, 0
fail, 15.3 s.

### N1130-1 (LOW, follow-up) - the failure is labelled `missing_payload`

`improve/actions.ts:372-375` and `:418-421` map any scaffold error to
`status: "missing_payload"`. An invalid title is not a missing payload. The
message text is carried through, so a user is not misled in practice. The brief
forbade a new response framework, so this is a follow-up, not a correction.

### N1130-2 (LOW, no action) - long descriptions now fold

`yaml.stringify` uses a default line width of 80, so a long description is
emitted as a folded plain scalar with 2-space continuation lines. I verified
that this round-trips exactly, and that the 2-space indent makes it impossible
for a folded line to start with `---` at column 0, so
`FRONTMATTER_RE` (`ingest/skills.ts:43`) cannot terminate early. Safe.

---

## Issue #1131 - unavailable routability evidence (focus: strict reads at CLI and MCP)

Files: `apps/axctl/src/queries/routability.ts`,
`apps/axctl/src/cli/cost-routability-daemonless.test.ts` (new)

### Verdict: NO REQUIRED CORRECTIONS

### Strict reads at the boundaries: correct, and correctly scoped

`routability.ts:734-737` moves the four decision inputs from `cacheRows` to
`cacheRowsOrFail`. `cacheRowsOrFail` is the pre-existing strict core of the
read seam (`packages/lib/src/duckdb/query.ts:60`), documented there as what "a
caller that genuinely wants the error (an HTTP boundary, a CLI that must exit
non-zero)" uses. This is reuse of the existing seam, not a new mechanism. No
new response framework was added, as required.

Scope is right on both edges:

- `loadLearnedJudgmentModel` (`routability.ts:683`) still uses defensive
  `cacheRows`, so the documented learned-model fallback is unchanged.
- Empty successful data still returns a valid zero result. The fifth test case
  proves it end to end on both transports.

The CLI reuses its existing failure path: no local handling was added in
`cli/commands/ax-cost.ts`, the error simply propagates and the process exits
non-zero. The MCP tool reuses `wrapToolError` (`mcp/wrap.ts`), the established
`isError: true` envelope. Neither boundary grew new code.

Type safety is confirmed: widening the error channel of `fetchRoutability`
compiles at all three call sites (CLI, MCP `tools.ts:886`, dashboard
`contract/insights.ts:103`) with 0 tsc errors.

### The failure injection is genuine

Each case renames exactly one column, and I checked each against the SQL:
`turn.seq` -> `TURNS_SQL:549`; `tool_call.command_norm` -> `TOOL_CALLS_SQL:577`;
`turn_token_usage.estimated_cost_usd` -> `TURN_USAGE_SQL:607`;
`agent_model.input_per_million_usd` -> `AGENT_MODELS_SQL:628`. One damaged
column maps to exactly one read, so each of the four inputs is independently
proven required. The test drives the real CLI binary and a real stdio MCP
client, not a mock, so removing the production change would fail it.

Isolation is sound: `AX_DUCKDB_SNAPSHOT` and `AX_SIDECAR_PATH` are both pinned
to the temp dir (`AX_SIDECAR_PATH` verified as the real override at
`packages/lib/src/sqlite/sidecar.ts:164`), plus `AX_NO_AUTO_INGEST=1`,
`AX_JUDGMENT_MODEL=regex`, `AX_PROGRESS=off`. No production store is touched.
`requireFts: true` is declared, which `scripts/check-ci-duckdb.test.ts` demands
of every suite reaching `publishCacheFixture`; that guard passes (132 pass).

Measured: 5 pass, 0 fail, 72.15 s.

### N1131-1 (MEDIUM, confirm or file follow-up) - the studio panel now 500s

`apps/axctl/src/dashboard/contract/insights.ts:103` wraps `fetchRoutability` in
`orInternal`, so a failed input read now returns HTTP 500 where it previously
returned a zero-valued body. That is the behaviour the issue asks for, but it
is a third transport the brief did not name, and the studio routability panel
needs an error state rather than a blank render. Confirm the frontend handles
it, or file a follow-up.

### N1131-2 (MEDIUM) - the suite costs 72 s for work it does not need

Every case builds its own full cache fixture, and `publishCacheFixture` builds
FTS indexes for each one - the `fts: rebuilding turn` / `fts: rebuilding commit`
lines in the run. Routability queries never touch FTS. Building one fixture and
copying it per case, or a fixture option that skips index building, would cut
most of that. Reusing `publishCacheFixture` was the right call for correctness;
this is a cost note, not a design objection.

### N1131-3 (LOW) - two assertions pin implementation text, not the contract

`cost-routability-daemonless.test.ts:56` requires the literal string
`DuckDbQueryError` on stderr, and `:59` requires `"not found"` inside the MCP
error payload - which is DuckDB's binder wording. The contract being defended is
"non-zero exit" and "`isError === true`", and both are already asserted on the
adjacent lines. A DuckDB upgrade or a friendlier CLI error renderer would break
these two lines for no behavioural reason.

### N1131-4 (LOW) - undrained stderr pipe

`cost-routability-daemonless.test.ts:48` sets `stderr: "pipe"` on the stdio
transport and never reads it. A server that wrote more than the pipe buffer
would block. Today's volume is one error line, so this is theoretical.

### N1131-5 (LOW) - fresh-install message quality

With no published snapshot, `ax cost routability` now exits 1 and prints the
tagged error object. I ran it: exit code 1, and the useful sentence
("no ax cache at <path> yet - run `ax ingest` to build it") is still in the
output, just wrapped in a raw object dump rather than the one-line form
`reportFailure` used to compose. Cosmetic; the exit code is the improvement.

### N1131-6 (LOW) - filename

`cost-routability-daemonless.test.ts` - nothing in the test concerns a daemon.
`cost-routability-availability.test.ts` would match the content.

### Process gap

Worktree 1131-fix has no REPORT.md, and `/tmp/fleet-ax-improvement-20260905.signals`
has no `mbp/decision-reads` line (1128 and 1130 both signalled). The work itself
is committed at 243e4d15 and complete.

---

## Summary

| Issue | Required corrections | Notes |
|---|---|---|
| #1128 | 1 - F1128-1, the new test times out at its default 30 s budget (reproduced, 2 of 4 runs) | 2 |
| #1130 | none | 2 |
| #1131 | none | 6, plus a missing report/signal |

All three fixes address real defects, stay inside their briefs, reuse existing
seams, and add no speculative structure. #1128 needs the timeout correction
before merge. #1130 and #1131 are mergeable as they stand.
