---
name: retro
description: Review AX improvement proposals, pending verdicts, and hook effectiveness when the user requests a retrospective.
---

# AX retrospective

Use the installed `ax` CLI to connect proposed instruction changes to evidence and subsequent outcomes.
Start with `ax doctor` when freshness or local operation is uncertain. AX uses embedded DuckDB and SQLite; no database server is required.

## Scope and decisions

Read queries are appropriate within the requested review. Accept, reject, or lock verdicts only for proposals the user selects or explicitly authorizes by selection criteria.
Reuse existing authorization for those actions. Do not infer authorization to accept every proposal from a request to inspect the queue.
Preserve the judgment sidecar. Resetting experiment state requires an explicit reset request.

## Current state

Read only the requested queue: use `ax improve list --status=open --json` for open proposals, `ax improve list --status=accepted --json` for accepted experiments, or `ax improve verdict --json` for verdicts. Read all three only for a general retrospective.
Summarize the requested queue and its evidence freshness. Old or empty data does not establish that a skill is unused.
If refreshing data is authorized, run the relevant ingest and check completion before relying on its measurements.

## Select the required procedure

- For unreviewed session backlogs, read [pending sessions](references/pending-sessions.md). Run this only when the review includes that backlog.
- For proposal decisions and task briefs, read [proposals](references/proposals.md).
- For experiment outcomes, read [verdicts](references/verdicts.md).
- For requested hook review or repeated hook failures, read [hooks](references/hooks.md).
- For acceptance patterns and recurring feedback, read [feedback](references/feedback.md).
- For command options or errors, read the relevant section of [commands](references/commands.md), then confirm with `--help` when needed.

Prefer removing demonstrated instruction costs over adding another universal checklist. Preserve constraints supported by failures or required workflows.
A smaller file or a popular skill is not proof of better outcomes. Compare similar tasks and models when evidence permits.

## Completion

Report accepted, rejected, and skipped proposals; locked verdicts; emitted briefs; implemented changes; and unresolved checks.
`ax improve accept` emits a task brief by default. It does not establish that a working skill has been installed.
Checkpoints occur after 3, 10, and 30 subsequent sessions, not after a fixed number of calendar days. Report the next pending session checkpoint.
Finish authorized implementation and verification before reporting it complete. Leave unselected decisions open.
