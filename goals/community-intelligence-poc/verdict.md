# Community Intelligence POC Verdict

## Answer

Yes, at the interaction-contract level. The state model connects community
knowledge to a reviewed local action without a new state table.

The POC does not validate measurement quality, privacy, registry compatibility,
or production integration.

The prototype confirms this cycle:

```text
shared pattern -> local review -> recommendation -> applied action -> trial -> result -> approved receipt
```

## Observed evidence

The improved walkthrough reaches `receipt approved`. Its sample result changes repair
episodes per session from `0.38` to `0.14`.

The regressed walkthrough also reaches `receipt approved`. Its sample result changes
the same metric from `0.38` to `0.52`.

The blocked walkthrough keeps the `shared pattern` stage. It reports that a
measured result is required before sharing.

Both valid receipts contain:

- A pattern reference and content hash.
- An applied intervention form and content hash.
- A task class, harness, and model family.
- A bound experiment, pattern hash, and intervention hash.
- A proof checkpoint, trial metric, and matched session count.
- A measured outcome, suggested production verdict, and metric delta.
- A content-stripped privacy label and privacy warning.

The receipts contain no transcript text, repository name, file path, prompt,
response, or tool payload. Exact metrics and rare contexts can still identify
a contributor.

## Design decision

Do not add a community lifecycle table.

Compute the local action stage from existing proposal, experiment, checkpoint,
and verdict records.

Keep community publication separate from local acceptance. Require a proof
checkpoint, matching experiment and intervention hashes, and user approval.

Keep improved and regressed receipts. Negative evidence prevents unsafe pattern
adoption.

## Smallest production slice

1. Add one read path for a prescriptive community pattern.
2. Add `ax patterns try <category/name>`.
3. Create a guidance proposal through the existing proposal service.
4. Store the pattern reference and hash in the proposal baseline JSON.
5. Reuse the existing accept, experiment, checkpoint, and verdict flow.
6. Add `ax improve proof <sig> --spar <report>` to attach measured proof.
7. Reject proof when its experiment or intervention hash does not match.
8. Add `ax patterns receipt <experiment>` to emit local JSON.
9. Require a proof checkpoint before receipt export or verdict sharing.
10. Keep upload outside this slice.

## Agent surface

Expose one read-only next-action result to agents.

It should return:

- The computed stage.
- One reason.
- One safe action.
- One CLI command.
- One verification rule.

Keep accept, reject, proof import, verdict, and upload actions in CLI or Studio.

## Remaining questions

- Which pattern categories are safe to convert into guidance automatically?
- What minimum group size and independent trial count protect privacy and trust?
- How should model and harness versions affect compatibility?
- How does a user challenge an incorrect community pattern?

These questions need production data. They do not block the tracer slice.
