# Community Intelligence POC Facts

These facts define the existing systems and the limits of this proof.

1. Accepted proposals become profile taste patterns in `apps/axctl/src/profile/taste.ts:70-96`.
2. `ax contribute pattern` opens a reviewed pull request in `apps/axctl/src/cli/commands/contribute.ts:154-190`.
3. Registry evidence and links are defined in `community/patterns/README.md:9-29,57-58`.
4. The compiler groups patterns in `packages/community-compile/src/compile.ts:223-240,293-326`.
5. The statistics client is in `packages/lib/src/shared/community.ts:683-730,832-834`.
6. The public page displays registry entries in `apps/site/app/routes/patterns.tsx:66-100,146-168`.
7. The public pattern card has no local try or adopt action.
8. MCP exposes read-only improve tools in `apps/axctl/src/mcp/tools.ts:433-523`.
9. The judgment sidecar stores proposals, experiments, checkpoints, and verdicts in `packages/schema/src/schema.sidecar.sql:57-89,154-190`.
10. Dojo spar measures cost, turns, time, repair lines, and episodes in `apps/axctl/src/dojo/spar.ts:31-118`.
11. Run evidence separates claims from tool-backed evidence in `apps/axctl/src/queries/run-evidence.ts`.
12. Prototype rules are in `docs/prototypes/README.md:3-7`.

## POC limits

- Use illustrative data.
- Use one prescriptive workflow pattern.
- Keep all state in browser memory.
- Keep the state reducer independent from the page.
- Require local review before a trial.
- Require an applied artifact and proof checkpoint before sharing.
- Require explicit approval before sharing.
- Share aggregate metrics only.
- Call receipts content-stripped until privacy thresholds exist.
- Keep negative results because they protect future users.

## Reuse map

| POC concept | Existing production owner |
|---|---|
| Shared pattern | Community pattern registry |
| Local fit | Classifier results and run evidence |
| Recommended action | Improve proposal |
| Applied action | Accepted proposal and scaffolded experiment |
| Trial | Improve experiment and dojo spar |
| Result | Checkpoint and verdict |
| Shared learning | Community compiler |

The POC tests the connections between these owners. It does not replace them.
