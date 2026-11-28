# PR 1124 review archive

Reviewed PR: #1124, `fix: harden ingest and project verification`.
Reviewed commit: `b2722590e4c9d0c35a456a3f90db755385ba4006`.
Comparison base: `455dff0a4624e74e03a50c78c4bc8b0cc108632b`.
Review scope: specification and observable correctness.
This archive records the earlier review. It does not describe later commits.

Recommendation: request changes for the four findings below.

## P1: Quote package paths in commands

Location: `apps/axctl/src/project/verify.ts:15–16,47–50`.

Specification: “handle Windows-style paths, repository traversal, multiple changed packages, package-local lockfiles, and ambiguous package-manager inference safely”.

The command builders insert package paths without shell quoting.
A direct function call for `front end/src/main.ts` returns:

```text
npm --prefix front end run typecheck
```

Spaces split the directory argument. Shell metacharacters can execute additional commands when the user runs the generated command.
Quote every directory argument with the established shell-argument helper.

## P2: Execute npm fallback commands inside the package

Location: `apps/axctl/src/project/verify.ts:47`.

Specification: “emit package-local verification commands for npm, pnpm, Yarn, and Bun projects”.

The generated command uses `npm --prefix frontend exec -- tsc --noEmit`.
The prefix selects package binaries but does not change the working directory for `npm exec`.
TypeScript can therefore read the repository configuration instead of the frontend configuration.

Verification uses a temporary package-local executable that prints its working directory.
`npm --prefix frontend exec --offline -- ax-spec-cwd` finds that executable and prints the repository root.
The command exits successfully without network access.
Change the working directory before executing the fallback command.

## P2: Select nested packages without a root manifest

Location: `apps/axctl/src/project/verify.ts:23–34`.

Specification: “discover nearest nested package manifests”.

Package selection uses the root manifest directory instead of `git.root`.
Without a root manifest, the discovered `/repo/frontend/package.json` does not match `frontend/src/main.ts`.
A direct function call returns `bunx tsc --noEmit`.
The frontend declares npm and a typecheck script, but the generated command ignores both.

Use the repository root independently of root manifest availability.

## P2: Remove the Bun fallback from npm test commands

Location: `apps/axctl/src/project/verify.ts:47–50,103`.

Specification: “emit package-local verification commands for npm, pnpm, Yarn, and Bun projects”.

A direct function call for an npm package without a test script returns:

```text
npm --prefix frontend exec -- bun test
```

This command still requires Bun and can install Bun through npm.
Select an established test runner, or report that no test command is available.

## Verification record

The earlier focused run completes with 28 passing tests, zero failures, and 88 assertions.
The run includes these files:

- `apps/axctl/src/project/stack.test.ts`
- `apps/axctl/src/project/verify.test.ts`
- `apps/axctl/src/ingest/deadline.test.ts`
- `apps/axctl/src/skills-frontmatter.test.ts`

Direct function calls reproduce findings one, three, and four.
The temporary offline executable reproduces finding two.
Existing passing tests do not cover these failures.
The review changes no source files and posts no external comments.
No tests run again when this archive is written.

---

_Generated with [ax](https://github.com/Necmttn/ax)._
