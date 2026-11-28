# Issue 1134: measurement-eligibility

Work only in /Users/necmttn/Projects/ax/.claude/worktrees/1134-fix.

 distinguish unavailable data from verdicts

### Eligibility

An experiment can receive new measurements only when all conditions hold:

- Its proposal status is `accepted`.
- Its experiment status is `scaffolded`.
- Its locked verdict is null.
- Its artifact path and installation timestamp exist.

Exclude `task_emitted`, `retired`, and `regressed` experiments.
Use installation time for the session threshold and opportunity interval.
Use the production `session.started_at` column from F01. Exclude recognized subagent sources from the session denominator.
Do not add repository or harness scope inference in this patch.

Detector support must follow actual code paths:

- Guidance requires its reconciled artifact path.
- Hooks require target tool, event name, and a usable marker identity.
- Skills require a resolvable candidate detector or the supported `tool=<name>` trigger.
- Automation, subagent, and harness-check forms have no current detector.

Keep support checks in one small helper shared by opportunities and checkpoints.
The helper returns eligibility and a reason. It must not query the database or introduce a service framework.
Data-dependent skill candidate availability still comes from the existing cache edge lookup.

### Existing storage supports an insufficient-data state

Use `checkpoint.suggested = null`. Do not extend the five human verdict values.
`schema.sidecar.sql` already allows null suggestions.
`StoredCheckpoint` and `CheckpointSnapshotDto.suggested` already permit null.

Extend the existing measured JSON with optional fields:

```ts
measurement_status?: "measured" | "insufficient_data";
reason?: "no_opportunities" | "detector_unavailable" | "artifact_unavailable" | "refresh_required";
measurement_version?: 2;
```

These are additive JSON fields, not DDL columns.
Retain opportunities, addressed, ratio, and built for compatibility.

Zero opportunities always means insufficient data. Frequency equality does not prove that a pattern disappeared.
Unavailable detectors also produce no suggested verdict.
For supported measurements with positive opportunities, retain the current ratio thresholds.
Label their result as observed use, not causal improvement.
Keep manual `no_longer_needed` available to users through the existing verdict command.

### Checkpoint refresh and previous rows

Do not consume a window permanently with an insufficient-data result.
Recompute an unlocked window on later explicit checkpoint runs when its last suggestion is null.
Also recompute old unreviewed rows that lack `measurement_version: 2`.
Never modify a row with `user_verdict`, even under `--force`.
Never modify any checkpoint when the experiment has a locked verdict.
Apply the new eligibility rules before any refresh.
Report excluded and insufficient-data counts separately from inserted and refreshed counts.

Old checkpoints for now-ineligible experiments must not appear as current recommendations.
Preserve their stored history, but suppress their suggested verdict in the current recommendation projection.
Return their lifecycle status as the reason. Do not delete historical sidecar rows.

## CLI and Studio compatibility

`dashboard/improve-proposals.ts:137–158` currently strips unknown measured fields.
Preserve the new optional status and reason fields there and in `CheckpointSnapshotDto`.
Existing JSON clients retain all old fields and accept nullable suggestions.

Change `improve verdict` text from `suggested: ?` to `insufficient data` when appropriate.
Show a short reason. Do not describe a missing detector as waiting for more sessions.
`experiments-section.tsx:98–103` currently renders null as `measuring…`.
Render `insufficient data`, `detector unavailable`, or the lifecycle state instead.

`dashboard/next-actions.ts:163–186` currently suggests locking a verdict even without a suggestion.
Only create a verdict-lock action for an eligible, measured checkpoint with a nonnull suggestion.
Keep the experiment visible in its normal list. Do not offer a one-click null verdict.
Do not change the accepted input values for manual verdicts or the API verdict endpoint.

## Explicit retro refresh

Change the retro skill's Step 1 into a sequential prerequisite followed by parallel reads:

1. Run `AX_NO_AUTO_INGEST=1 ax improve checkpoint --json`.
2. If it succeeds, run the existing proposal and verdict reads.
3. If it fails, report that measurement is unavailable. Do not treat older suggestions as refreshed results.

Do not run `--force` during ordinary retros.
Do not trigger ingest automatically from checkpoint or verdict reads.
The checkpoint command reads the published snapshot and writes only checkpoint judgments.
It does not parse transcripts, change guidance, or lock verdicts.
Use one SQL statement per experiment for the version marker and all required measurement counts.
Use the existing read service; do not open the live DuckDB file.

If the user requests current transcript evidence, run ingest first and await successful publication.
Then run checkpoint, then verdict reads. Do not run these three operations in parallel.
Update the skill's side-effect description to include checkpoint measurements.



Full approved specification: /tmp/ax-measurement-spec.md. Implement ONLY this chunk. Root authorizes this correction. Write concise plan first. Consult Effect guides and local v4 source before Effect edits. Test temporary stores with production DDL. Set AX_NO_AUTO_INGEST=1 and AX_DUCKDB_DYLIB=/Users/necmttn/Projects/ax/dist/duckdb/libduckdb.dylib. Preserve judgments and user decisions. Issue 1134 owns shared eligibility semantics. This brief overrides conflicting details in older plan files.

SCOPE PIN: deliver exactly what the chunk spec asks, at the scope intended; if a better approach or an
adjacent improvement exists, note it in ONE sentence in REPORT.md and continue as briefed - never widen,
narrow, or transform the chunk.
WORKFLOW (mandatory): FIRST write a short plan before touching code (decompose into tasks, name files+tests,
sequence). THEN strict TDD per task: write the failing test FIRST (bun:test, following adjacent tests), run it and see it fail, make it pass, refactor. SEAM
RULE: mock ONLY non-deterministic leaves (model/LLM, clock, net), NEVER the code path this chunk is named
after; add one test asserting the real observable effect at the real seam, not that a mocked dispatch was
called (if the test still passes with the mock removed, it tests nothing). Read CLAUDE.md for repo
conventions. WORKTREE GUARD: work ONLY in this worktree; never cd to or commit in the primary checkout;
run gates from the worktree. GATES before done: bun run typecheck and the focused behavioral suites; root runs the full bun test gate. Then run git add -A ':!BRIEF.md' ':!REPORT.md' && git commit (one
conventional commit; worktree-root scratch never ships - and an uncommitted worktree is treated as
UNFINISHED), STOP and report as `mbp/measurement-eligibility`: commit SHA + test
summary + concerns.
Do NOT pause to ask how to finish; do NOT push, open a PR, or merge - the orchestrator owns review + merge. SIGNAL
STEP (mandatory, LAST, even on failure): emit the lifecycle event - on DONE (work committed) run
`bun ~/Projects/fleetboard/fleetctl.ts event BUILT --machine mbp --chunk measurement-eligibility --gist
"<one-line gist>"` (DONE maps to BUILT at commit); on BLOCKED/ERROR there is no lifecycle stage - ring
`bun ~/Projects/fleetboard/fleetctl.ts attn ax-improvement-20260905 "mbp/measurement-eligibility BLOCKED|ERROR: <one-line gist>"`
and write the detail + what you need into REPORT.md at the worktree root. FALLBACK only when the board
is unreachable (the fleetctl command exits non-zero): append one line `date -Iseconds` + " mbp/measurement-eligibility
DONE|BLOCKED|ERROR <one-line gist>" to /tmp/fleet-ax-improvement-20260905.signals. Stopping without signaling means the orchestrator
may never see your result.


## Root design decision
Use one SQL statement per experiment for required measurement counts. This gives each checkpoint a consistent published-snapshot read without a new snapshot service or file copy. Disable automatic ingest in the explicit retro prerequisite. Cross-experiment snapshot pinning is outside this bounded correction. Consult /Users/necmttn/.dotfiles/codex/.codex/skills/writing-for-agents/SKILL.md and SKILL-MECHANICS.md before editing skills/retro/SKILL.md. Do not add keyword-only tests for prose; inspect ordering and failure guidance directly. The implementation plan is /tmp/ax-1134-plan.md.


## Approved cache compatibility guard
Implement the reader half of /tmp/ax-1134-cache-version.md. Issue 1133 owns the writer sentinel. Read its version in the SAME per-experiment SQL statement as required counts, not a separate read that can cross a publication. Missing, null, old, or unknown versions produce insufficient_data with refresh_required. Preserve reviewed checkpoints and locked experiments. Expose cacheRefreshRequired even when no window is due. Do not treat SQL failure as a missing marker. Retro reports that evidence needs derivation; it does not start ingest automatically. Recompute ordinary null windows after corrected published evidence becomes available. Add production-DDL regressions for old positive rows without a valid marker. This compatibility guard is required to prevent old cached false positives from acquiring measurement_version 2.

When the explicit checkpoint command sees an invalid cache marker, refresh all due unreviewed windows to refresh_required, including current version-two positive suggestions. Otherwise an old positive result can survive a failed derivation. The sidecar-only verdict projection validates stored measurement version/status; do not add a fresh cache dependency to every verdict read. Stored version-two evidence describes its last successful explicit measurement. The retro prerequisite refreshes it before recommendation reads. Preserve all reviewed rows and locked experiments.

For retro, apply AX_NO_AUTO_INGEST=1 to the dependent verdict reads as well as the checkpoint prerequisite. A prefix on only the first command does not disable the global freshness drive for later commands. Keep this local to the skill workflow; do not change the global freshness-drive policy.

While editing retro, correct its Step 2 acceptance description: default ax improve accept emits a task brief, not SKILL.md. Report the returned task_path and describe reconciliation with ax improve lint after the requested implementation. Do not claim that acceptance alone installs the artifact. This is a small documentation correction to the same workflow, not a new automatic implementation flow.

Inside the checkpoint write transaction, recheck current experiment eligibility as well as locked_verdict and user_verdict. If the experiment retires or its recorded installation changes during the cache read, do not publish measurements for the stale installation. Skip that attempt; a later explicit run can measure the current state. Use the current sidecar row and the same installation timestamp/artifact identity that the calculation used. Do not add a cross-store transaction.

Bump OPPORTUNITY_VERSION when this chunk changes opportunity eligibility or the skill installation-time interval. Issue 1133's marker certifies its own artifact-identity rules; it cannot certify these later matching changes. Use a distinct explicit token, such as eligible-install-v3, shared by writer and checkpoint reader. measurement_version: 2 remains the measured JSON format version. Test that a published issue-1133 marker still requires derivation under the final eligibility rules.


## Parallel work exclusion
Root owns issue 1140 for the retired Studio ingest overlay. Do not edit Shell.tsx, ingest-splash.tsx, api.ingest, or their styles. Keep the measurement presentation changes within this issue scope. Root will combine the separate cleanup before the final Studio compiler check.

## Active review feedback
Read /tmp/ax-1134-review-feedback.md before final verification. Root requires installation-time predicates on checkpoint opportunity counts, with a regression for stale cached positive rows.
