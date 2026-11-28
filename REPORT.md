mbp/skill-metadata: DONE

Commit: 65709f10

The YAML serializer now writes the generated metadata.
Empty normalized names cause an error before filesystem operations.
Valid names retain their paths.
Existing files retain their replacement protection.
The tests use the actual skill parser and temporary files.

F05 at 455dff0a: confirmed.
The source inserts the hypothesis into YAML without quoting.
The new colon test fails before the correction.
The quote and YAML scalar tests also fail before the correction.
The empty-name tests report success before the correction.
All these tests pass after the correction.

Checks:
- `AX_NO_AUTO_INGEST=1 bun test apps/axctl/src/improve/skill-scaffold.test.ts apps/axctl/src/ingest/skills.test.ts`: 20 pass, 0 fail.
- `AX_NO_AUTO_INGEST=1 DUCKDB_LIBRARY_PATH=/Users/necmttn/Projects/ax/dist/duckdb/libduckdb.dylib bun test apps/axctl/src/improve/agent-accept.test.ts`: 11 pass, 0 fail.
- `AX_NO_AUTO_INGEST=1 bun run typecheck`: exit 0, with Effect warnings and messages.
- `git diff --check`: pass.

Cases include colons, quotes, newlines, Unicode, YAML scalar text, and empty normalized names.
Empty-name tests also check forced replacement and directory creation.
The acceptance tests use temporary SQLite files.
No production database operations occur.

Concerns: Root must run the full test suite and complete review and merge.
Fleetboard authentication remains unavailable.
The local signal file records completion at `/tmp/fleet-ax-improvement-20260905.signals`.
No authentication retry or phone alert occurs.
