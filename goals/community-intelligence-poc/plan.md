# Community Intelligence POC Plan

**Goal:** Test the complete shared-pattern cycle with one throwaway logic demo.

**Owner:** The active ax goal agent.

**Run method:** Open `docs/prototypes/community-intelligence-loop.html` in a browser.

**Exit rule:** Keep the state contract and verdict. Remove this HTML after production validation.

## Scope

Create one HTML file and one verdict file. Do not change production code.

```text
shared pattern -> local review -> recommendation -> applied action -> trial -> result -> approved receipt
```

## Task 1: Confirm reuse boundaries

- [x] Read `facts.md`.
- [x] Map each POC concept to one production owner.
- [x] Confirm that the missing part is the connection between owners.

Completion criterion: Every POC concept maps to one existing owner.

## Task 2: Build the logic prototype

- [x] State the question, owner, run method, and exit rule.
- [x] Put transition logic in one pure reducer.
- [x] Show the complete state after each action.
- [x] Add free-play actions.
- [x] Add improved, regressed, and blocked-sharing walkthroughs.
- [x] Mark all counts as illustrative.

Completion criterion: A user can run each walkthrough by opening one file.

## Task 3: Apply safety gates

- [x] Block a trial before local review.
- [x] Block a trial before the approved action has a fixed content hash.
- [x] Block a result before a trial.
- [x] Block sharing before a measured result.
- [x] Require a proof checkpoint that binds the experiment and intervention.
- [x] Require explicit share approval.
- [x] Keep private content out of the receipt.
- [x] Permit improved and regressed receipts.

Completion criterion: Invalid actions keep the current stage and explain the block.

## Task 4: Verify and record the answer

- [x] Open the prototype with a browser tool.
- [x] Complete all three walkthroughs.
- [x] Inspect the final receipt fields.
- [x] Record the answer in `verdict.md`.
- [x] Confirm that only goal and prototype files changed.

Completion criterion: `verdict.md` contains evidence from the running prototype.

## Later production slice

1. Read one prescriptive registry pattern.
2. Create one local guidance proposal with its pattern reference and content hash.
3. Reuse the existing experiment and verdict flow.
4. Emit one local receipt.
5. Keep upload as a separate approved action.

Do not start this production slice during the POC goal.

## Execution evidence

- Improved walkthrough: stage `receipt approved`; outcome `improved`; six steps complete.
- Regressed walkthrough: stage `receipt approved`; outcome `regressed`; six steps complete.
- Blocked walkthrough: stage `shared pattern`; share blocked; no receipt created.
- Browser console: no errors.
- Visual check: the complete decision and receipt remain readable at desktop width.
