# Hooks reference

Read the section relevant to the current task. Code paths and commands are relative to the repository root. Use the installed CLI help and current source registry for exact command availability.

## Hooks SDK

`@ax/hooks-sdk` (packages/hooks-sdk) - author agent hooks once in typed Effect
TS, run them on Claude Code + Codex. Hook = one file in `~/.ax/hooks/`
default-exporting `defineHook({ name, events, matcher, run })`; fire path is
`bun <file>.ts` (no axctl in the hot path; ~70ms). Verdicts: allow / block /
warn / inject; defects fail OPEN. `GitEnv` service makes guards layer-testable.

- **Two scaffold paths by build (`isCompiledBinary()` = running inside `/$bunfs`):**
  - *Source checkout*: `ax hooks init` writes editable `.ts` hooks + a
    `package.json` with a `file:` dep on packages/hooks-sdk, then `bun install`.
    Hooks fire as `bun <file>.ts` against the workspace.
  - *Compiled binary*: no source tree to `file:`-dep, so the binary embeds a
    **pre-bundled standalone `.js` per guard** (effect inlined) via codegen -
    `scripts/gen-hooks-embed.ts` mirrors `gen-studio-embed.ts`: bundles each
    starter hook to `apps/axctl/.hooks-embed-build/<guard>.js`, rewrites
    `hooks-embed.gen.ts` with `{ type: "file" }` imports, build-axctl.ts compiles
    then restores the committed empty stub. `ax hooks init` writes those bundles
    to `~/.ax/hooks/*.js` (no package.json, no `bun install`); they fire as
    `bun <file>.js` offline. (#573, follow-up to #564.) Both still require `bun`
    on PATH. `@ax` npm scope is taken, so embedding beats publishing.
- `GUARD_NAMES` + the starter wrapper live in the dep-free `guard-names.ts`
  (shared by the runtime scaffolder and the build-time bundler).
- `ax hooks install <file>` works on **both** builds: a compiled binary can
  dynamically import the self-contained `.js` bundle to read its meta. A missing
  file fails with `SdkHookFileNotFoundError` (#564); native (non-SDK)
  `ax hooks add` works everywhere.
- `ax hooks init` - scaffold `~/.ax/hooks` (source: `file:` dep on
  packages/hooks-sdk, re-run after the SDK moves; binary: writes embedded bundles).
  Also scaffolds the **dispatcher** `dispatch.ts`/`.js` (`DISPATCHER_NAME`): one
  spawn that multiplexes ALL guards (decode once -> run matching guards
  in-process -> `mergeVerdicts` -> encode once), replacing N fat per-guard
  bundles. Standalone bundle ~0.9 MB (one, vs ~1.5 MB across four), embedded +
  scaffolded like the per-guard bundles. Runtime is live (`bun dispatch.ts`);
  `ax hooks install --all` now registers the single dispatcher (see below).
- **Warm fast-path** `POST /hooks/eval` (`routes/hooks.ts`, capability
  `hooks_eval`), served by `ax studio` while it happens to be up:
  warm-evaluates the dispatcher via `dispatchEvent`,
  skipping the cold `bun` spawn + bundle parse. DB-free (only GitEnvLive),
  fail-open (unreadable body / any error -> allow). **Env-forwarding:** a
  server-evaluated guard sees the SERVER's `process.env`, not the agent's, so
  the payload carries an `_ax_env` allowlist (decode -> `event.env`) and guards
  read `readEnv(event, NAME) = event.env?.[NAME] ?? process.env[NAME]` for
  bypass flags (`ALLOW_MAIN_WRITE`/`ALLOW_BRANCH_CHECKOUT`/
  `ALLOW_DIRTY_MAIN_MUTATION`) + `AX_SPEND_MODE` - additive, so the spawned path
  is unchanged.
- **Daemon shim** (`ax hooks install --all --daemon`, OPT-IN; default stays the
  direct dispatcher - and note the default is the right choice now that nothing
  is always-on, so the shim's fallback path is the COMMON path): an EFFECT-FREE bun shim (`@ax/hooks-sdk/shim-core`
  `runShim`, scaffolded `dispatch-shim.{ts,js}` via `SHIM_NAME`) that forwards
  `_ax_env` and POSTs to `/hooks/eval` (fast path, no effect parse), and on a
  daemon-down/timeout/non-2xx LAZY-imports the sibling dispatch bundle
  (`runDispatchFromStdin`) so guards still fire offline. The install swaps the
  dispatcher command for the shim and removes the other dispatcher-family entry
  (`dispatcherFamilyCommands` + `keepCommand` in `planLegacyRemoval`) so a
  dispatch<->shim switch never double-fires. Pure bits (`withForwardedEnv`,
  `planLegacyRemoval`) unit-tested; the full round-trip is **live-verified**
  against a source-booted server (up -> warm verdict + forwarded bypass
  honored; killed -> fallback still blocks).
- `ax hooks install <abs-file> --providers=claude,codex` - idempotent fan-out
  into provider configs via the existing codecs (ax ownership markers)
- `ax hooks install --all [--providers=claude,codex] [--dir=~/.ax/hooks]` -
  one-shot: register the **dispatcher** once per (provider, event) - per-event
  tool matchers UNION-ed via `dispatchInstallPlan` so it fires only on tools a
  guard claims - and **migrate off legacy per-guard entries** (ax-owned rows
  whose command is `bun <dir>/<guard>.{ts,js}`; user-authored hooks are never
  touched). Pure planning (`planDispatcherInstall` / `planLegacyRemoval` in
  `dispatch-install.ts`) is unit-tested; `installDispatcher` has an in-process
  integration test (real temp config, no store at all -
  `readAllHooks(withEvidence:false)` opens neither the cache nor the sidecar).
  `ax install`'s tail nudges `ax hooks init &&
  ax hooks install --all`. Release binary needs NO repo checkout (#573).
- `ax hooks backtest <file> [--days]` - replay tool_call history through the
  hook in-process; state-dependent checks use CURRENT repo state (caveat printed)
- `ax hooks bench <file> [--days --runs --budget-ms --json]` - latency ledger:
  per-fire p50/p95 from real bun spawns, est fires/day from tool_call history,
  installed-chain budget vs --budget-ms default 250. Pairs with `ax hooks backtest`
  (benefit) for dojo hook proposals.
- `ax hooks latency [--days=7] [--baseline=21] [--json]` - regression lens over
  hook_command_invocation.duration_ms: compare recent vs baseline p95 per hook
  event (hook_name is event-granular, e.g. PreToolUse:Bash, UserPromptSubmit),
  flag regressions (factor 1.5, ≥15ms delta, ≥20 samples). Empty-state when
  duration_ms is absent (provider-reported; run bench for synthetic measure).
- `ax hooks cases` - deterministic feedback-case backtests (enforce-worktree
  candidate query + structured pass/fail verdict; separate from backtest)
- **What ax can observe about hook fires (#743).** Claude Code records a fire in
  only two ways, and ax reads both: a `hook_success` attachment (written ONLY
  when the hook produced stdout/stderr/content) and, for a BLOCKED call, the
  tool_result text `PreToolUse:Bash hook error: [<command>]: <msg>` - parsed by
  `parseHookBlocksFromText` (`apps/axctl/src/ingest/hook-block-text.ts`) into the
  same `harness_hook_event` + `hook_command_invocation` rows, `source_type =
  "tool_result_text"`, keyed so an attachment and a text fire collapse into one
  row. Current CC emits NO `hook_progress` and NO `hook_blocking_error`
  attachment; the legacy shapes stay parsed for old transcripts. A hook that
  passes SILENTLY is written nowhere, so an empty `ax hooks summary` is not
  evidence a hook never ran - both hook tables say so in their empty state
  (`HOOK_EMPTY_NOTE`). Agent-tool hooks are additionally exempt upstream (CC
  #39814/#40580); their advice is captured by the advise-tap, not the transcript.
  Backfilling blocked fires from older transcripts needs
  `ax ingest --reparse=claude` (watermarked files are skipped otherwise;
  `apps/axctl/src/ingest/reparse-targets.ts` maps each target to its
  `AX_REDERIVE_*` switch).
- Codex: new hook entries written to `~/.codex/hooks.json` when that file
  exists; falls back to `~/.codex/config.toml` otherwise. New/changed entries
  require interactive trust approval in the codex TUI before they fire.
- The worktree guards (enforce-worktree, enforce-worktree-write) run via the
  SDK in both harnesses; bash originals retired (kept on disk as fallback)

