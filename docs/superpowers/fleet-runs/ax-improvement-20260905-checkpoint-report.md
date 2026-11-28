Plan:
1. Audit F01 in derive-checkpoints.ts and its test at commit 455dff0a.
2. Replace the test schema with production DuckDB DDL in derive-checkpoints.test.ts.
3. Run the real checkpoint operation and confirm the schema failure.
4. Change the session query to started_at in derive-checkpoints.ts.
5. Test older sessions, boundary sessions, thresholds, identifiers, repeated calls, and force behavior with temporary databases.
6. Run focused tests and bun run typecheck. Commit the code and tests.
7. Record results here. Append the final status to the local signal file.

The brief authorizes the real checkpoint operation as the test boundary.

Results:
- F01 is present at commit 455dff0a.
- The query uses session.created_at, but the production schema defines started_at and ended_at.
- The original test defines created_at and therefore conceals the error.
- The production DDL test first fails with: Referenced column "created_at" not found in FROM clause!
- The corrected query uses started_at > experiment.created_at.
- Tests use temporary DuckDB files, published snapshots, and a temporary SQLite database.
- Tests cover 0, 2, 3, 9, 10, 29, and 30 subsequent sessions.
- Earlier sessions, exact boundary sessions, and null start times do not count.
- Repeated calls preserve rows. Force updates measurements and observation times with the same identifiers.
- Verdict calculations remain unchanged.
- Focused tests: 25 pass, 0 fail, 107 assertions across five files.
- Focused files: derive-checkpoints.test.ts, judgment-proposals.test.ts, grounded-files.e2e.test.ts, verdict-pending.test.ts, show.test.ts.
- All test commands set AX_NO_AUTO_INGEST=1 and use the specified DuckDB library.
- No production database operations occur.
- The root agent owns the full test gate, review, and merge.
- bun run typecheck passes with exit code 0. Effect warnings and informational messages remain.
- git diff --check passes.

Concerns: The root agent must run the full test suite before merge.

Status: mbp/checkpoint DONE
Commit: 5c2682256b4f2c08a879d1e1cd1589ac52d0d41c
Only BRIEF.md and REPORT.md remain untracked.
The user directs use of the local signal file because Fleetboard authentication is unavailable.
No authentication retry or phone alert occurs.
Completion signal: /tmp/fleet-ax-improvement-20260905.signals
