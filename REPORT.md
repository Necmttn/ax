# Report

Status: DONE

Commits:

- `546c57ba fix(ci): pass STATIC_LIBCPP through env`
- `9ab49e56 fix(ci): install workspace before DuckDB smoke`

## Cause

Bash classifies assignment words before parameter expansion.

The conditional expansion produced `STATIC_LIBCPP=1` after this classification.

Bash then used that text as a command name and returned status 127.

## Change

The build script now creates an environment argument array.

The script adds `STATIC_LIBCPP` only when the caller sets it.

The script uses `env` to pass all build variables to `make`.

The regression test runs the real script with controlled Linux build tools.

The test verifies all required variables and both air-gap smoke paths.

## Verification

- `bun test scripts/build-duckdb.test.ts scripts/check-ci-duckdb.test.ts`: 15 pass, 2 environment skips, 0 fail.
- `bash -n scripts/build-duckdb.sh`: pass.
- `shellcheck scripts/build-duckdb.sh`: pass.
- YAML parsing for both DuckDB workflows: pass.
- `bunx tsc --noEmit --pretty false`: status 0.
- `git diff --check`: pass.

The custom artifact job and air-gap smoke remain unchanged.

The existing `bun.lock` change is not in the commit.

## Follow-up CI failure

GitHub run `31871822131` completes the DuckDB build and shell smoke.

The dynamic library smoke then cannot resolve `@ax/lib/duckdb/internal`.

The DuckDB job uses Bun but does not install workspace dependencies.

The workflow now runs `bun install --frozen-lockfile` before all build and smoke paths.

The air-gap smoke settings and commands remain unchanged.

A regression test verifies that installation occurs before the build script.

Follow-up verification:

- The workspace import resolves after the frozen install.
- Focused tests: 16 pass, 2 environment skips, 0 fail.
- The frozen install completes with no changes.
- Bash syntax and ShellCheck pass.
- CI YAML parsing passes.
- TypeScript validation returns status 0.
