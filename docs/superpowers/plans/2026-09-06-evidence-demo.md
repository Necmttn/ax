# AX evidence demonstration

## Outcome

A read-only `ax skills audit` command turns existing local evidence into an ordered review list. A local correction receipt shows a file-size change without claiming a quality or cost improvement. Markdown and JSON output support inspection. An explicitly selected share mode removes private identifiers by construction. No upload occurs.

## Acceptance

- Use published CacheRead data. Do not modify skills, judgment, or ingestion state.
- Separate recorded invocations from recorded auto-load activations. Neither proves that instructions were followed.
- Show the evidence window, catalog age, missing size data, and lack of outcome measurements.
- Exclude deleted skills and synthetic provider tools. Preserve identity when different files have the same name.
- Rank review candidates deterministically. Explain ranking as a review heuristic, not an effectiveness score.
- Never equate bytes, token estimates, cost, quota, and task quality.
- Share output uses anonymous labels and allowlisted aggregate fields; no path, skill name, session identifier, prompt, description, or raw content.
- Correction receipt reads explicit before/after files, hashes and counts their bytes, and reports an unmeasured outcome. It never replaces files.
- Verify query behavior with isolated DuckDB fixtures, output privacy with adversarial fixtures, and real CLI behavior.
- Generate a demonstration from the user's existing audit evidence. Preserve the original evidence outside version control.

## Work ownership

- Parent: contract, CLI integration, real demonstration, review and final gates.
- mbp/audit-query: query and ranking implementation with fixture tests.
- mbp/audit-report: pure report/receipt rendering with privacy tests.
- Independent review: cross-engine review after integration.

Builders use separate worktrees from this integration branch. Other fleet repairs in improve/acceptance/artifact identity are excluded.

## Coordination

Fleetboard registration fails with `unauthorized`. The local ledger is `docs/superpowers/fleet-runs/ax-evidence-20260906.jsonl`. The run uses herdr session `fleet-ax-evidence-20260906`. No main merge, publication, or deployment occurs in this run. The integration branch is the review target.

## Research basis

The reviewed X research is in `/Users/necmttn/Projects/plans/x-trends-2026-09-06/REPORT.md`. Skills/AGENTS audits are the immediate launch topic. Generic profile sharing is insufficient. A concrete correction with honest evidence is the proposed shareable unit. These are product hypotheses, not measured demand.

## Deferred

Automatic rewrite, controlled output-quality experiments, quota savings, global skill swaps, and public posting.
