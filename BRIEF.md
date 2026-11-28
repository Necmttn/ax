# Issue 1133: artifact-identity

Work only in /Users/necmttn/Projects/ax/.claude/worktrees/1133-fix.

 use observed artifact identity

### Guidance

`derive-opportunities.ts:448,469` currently ignores `experiment.artifact_path`.
`lint.ts:530–531` already stores the actual marker file there.

Use that recorded path for guidance measurements. Require a nonempty artifact path and `scaffolded_at`.
Do not substitute `~/.claude/CLAUDE.md` when the proposal contains bare `CLAUDE.md`.
For older experiments without a recorded path, report unavailable artifact evidence. Ask the user to run lint in the target repository.
This avoids reading a different global file merely because its basename matches.
Use `scaffolded_at` as the earliest measurement time. Acceptance can precede installation by days.
Preserve the current file-change indicator for this bounded patch. Describe it as file activity, not proof of improved behavior.

### Hooks

Keep `artifact_path` as the actual configuration file. Do not replace it with a guessed `.sh` pathname.
The normal task template installs a command containing `ax:<dedupe_sig>`.
`parseHookCommandMarkers` already parses that exact marker identity.
The invocation table stores command, session, event name, tool-call references, effect, and provider status.

Producer verification: `transcripts.ts:774–798` reads the complete progress command.
`transcripts.ts:827–842` reads the complete success attachment command.
`transcripts.ts:875–905` preserves the command recovered from a blocked tool result.
`transcripts.ts:750–756,1491–1503` stores that command without marker removal.
`hook-block-text.ts:12–16` documents an observed command containing an ax marker.
Thus the normal producer preserves the marker when the harness records the command.
Silent successful executions remain unobservable. Do not infer them from configuration presence.

Extend the active experiment read model with `dedupe_sig`, `scaffolded_at`, and configured event name.
Remove the `.sh`-basename requirement from the normal hook measurement path.
Read invocation command and timestamp after installation. Match markers through the existing parser, then compare complete marker IDs.
Do not use SQL substring matching as the identity check. Prefix collisions and shell filename differences must not match.
Match the configured event name. Match the opportunity's session to the invocation's session.
Prefer exact `tool_call` or `tool_call_id` correlation when both records contain it.
Only use the existing time window when exact tool-call identity is unavailable. Keep that fallback inside the same session.
Do not credit `progress_only` records or records whose effect is `no_op` or `unknown`.
Reuse the established real-effect predicate if available. Do not introduce a second effect vocabulary.
`derive-run-evidence.ts:581–585` already identifies real effects as blocked, injected_context, modified_input, or notified.

A hook without the installed marker remains unmeasured. Report missing identity instead of guessing an executable from a proposal.
This supports shell wrappers, Python, Node, Bun, and inline commands without a shell parser or schema migration.

### Stale opportunity rows

Old `was_addressed` values must not remain authoritative after matching changes.
Rebuild each selected experiment's opportunity rows within the existing cache write transaction.
Delete only that experiment's derived opportunity rows before inserting its newly computed set.
Preserve unrelated experiments and all sidecar judgments.
If an installed artifact cannot be resolved, clear that experiment's obsolete derived rows and report unavailable evidence.



Full approved specification: /tmp/ax-measurement-spec.md. Implement ONLY this chunk. Root authorizes this correction. Write concise plan first. Consult Effect guides and local v4 source before Effect edits. Test temporary stores with production DDL. Set AX_NO_AUTO_INGEST=1 and AX_DUCKDB_DYLIB=/Users/necmttn/Projects/ax/dist/duckdb/libduckdb.dylib. Preserve judgments and user decisions. For1133 do not edit checkpoints or introduce an eligibility framework;1134 owns shared eligibility semantics.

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
UNFINISHED), STOP and report as `mbp/artifact-identity`: commit SHA + test
summary + concerns.
Do NOT pause to ask how to finish; do NOT push, open a PR, or merge - the orchestrator owns review + merge. SIGNAL
STEP (mandatory, LAST, even on failure): emit the lifecycle event - on DONE (work committed) run
`bun ~/Projects/fleetboard/fleetctl.ts event BUILT --machine mbp --chunk artifact-identity --gist
"<one-line gist>"` (DONE maps to BUILT at commit); on BLOCKED/ERROR there is no lifecycle stage - ring
`bun ~/Projects/fleetboard/fleetctl.ts attn ax-improvement-20260905 "mbp/artifact-identity BLOCKED|ERROR: <one-line gist>"`
and write the detail + what you need into REPORT.md at the worktree root. FALLBACK only when the board
is unreachable (the fleetctl command exits non-zero): append one line `date -Iseconds` + " mbp/artifact-identity
DONE|BLOCKED|ERROR <one-line gist>" to /tmp/fleet-ax-improvement-20260905.signals. Stopping without signaling means the orchestrator
may never see your result.

