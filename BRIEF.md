# fix(improve): serialize generated skill frontmatter safely

Issue: https://github.com/Necmttn/ax/issues/1130
Worktree: /Users/necmttn/Projects/ax/.claude/worktrees/1130-fix

scaffoldContent inserts the proposal hypothesis into YAML without quoting. The text Problem: repeated root checks produces invalid YAML.

Scope: serialize metadata with existing YAML facilities and verify generated content through the actual skill parser. Handle titles whose normalized name is empty without writing an unnamed skill at the base directory. Preserve existing valid names and non-overwrite behavior. Do not change provider discovery or installation defaults.

Acceptance: colon, quote, newline, Unicode, and empty-name cases pass at the real scaffold/parser boundary. Invalid input cannot leave a successful unusable artifact. Run focused tests and TypeScript checks. Audit F05 at commit 455dff0a.

Use only temporary database and filesystem fixtures. Set AX_NO_AUTO_INGEST=1. DuckDB library: /Users/necmttn/Projects/ax/dist/duckdb/libduckdb.dylib. Consult effect-solutions list/show and the local Effect v4 source before Effect edits. No production database operations. Report in short, simple English.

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
UNFINISHED), STOP and report as `mbp/skill-metadata`: commit SHA + test
summary + concerns.
Do NOT pause to ask how to finish; do NOT push, open a PR, or merge - the orchestrator owns review + merge. SIGNAL
STEP (mandatory, LAST, even on failure): emit the lifecycle event - on DONE (work committed) run
`bun ~/Projects/fleetboard/fleetctl.ts event BUILT --machine mbp --chunk skill-metadata --gist
"<one-line gist>"` (DONE maps to BUILT at commit); on BLOCKED/ERROR there is no lifecycle stage - ring
`bun ~/Projects/fleetboard/fleetctl.ts attn ax-improvement-20260905 "mbp/skill-metadata BLOCKED|ERROR: <one-line gist>"`
and write the detail + what you need into REPORT.md at the worktree root. FALLBACK only when the board
is unreachable (the fleetctl command exits non-zero): append one line `date -Iseconds` + " mbp/skill-metadata
DONE|BLOCKED|ERROR <one-line gist>" to /tmp/fleet-ax-improvement-20260905.signals. Stopping without signaling means the orchestrator
may never see your result.
