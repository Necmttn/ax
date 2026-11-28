# Skill audit format report

Follow-up complete. Parent can read this file.

## Commit

- `f6778adf` `fix(skills): isolate receipt limits and ISO times`
- Prior owned: `8c13f6be`, `1b7f1956`
- Branch: `feat/ax-evidence-audit-report-20260906`
- Files: `apps/axctl/src/skills/audit-format.ts`, `apps/axctl/src/skills/audit-format.test.ts`
- `BRIEF.md` and this report are not in the commit.

## Tests

- `bun test apps/axctl/src/skills/audit-format.test.ts` exit 0. 17 pass, 0 fail.
- Renderer and receipt tests only. No database tests.

New coverage:

- Receipt limits say exact input file bytes and do not say cached file size.
- Share output drops malformed `generatedAt` / `windowStart` instead of copying them.
- Audit Markdown prints `windowStart` to `generatedAt` and keeps the spar-session limit.

## Interpretation limits

Audit:

- Byte counts are cached file size.
- Observations do not prove instructions were followed.
- Prioritization is a review heuristic.
- There is no measured quality, cost, or quota improvement.
- Spar sessions remain in observed counts.

Receipt:

- Byte counts are exact input file bytes, not cached size.
- A byte change does not show instruction equivalence or performance.
- There is no measured quality, cost, or quota improvement.

## Isolation

- Tests set `AX_NO_AUTO_INGEST=1`, `AX_DUCKDB_SNAPSHOT`, `AX_DATA_DIR`, and `AX_SIDECAR_PATH` to a temp dir.
- `HOME` and `CODEX_HOME` are unchanged.

## Concerns

- Invalid timestamps become `null` / `-` in every format, not only share JSON.
- CLI, query ranking, and file reads stay with the parent.

## Adjacent (not done)

- Wire `ax skills audit` in CLI.
- No ingest, push, PR, merge, or publish.
