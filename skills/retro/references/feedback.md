## How to track feedback

The retro itself produces durable signal that the experiment loop
already captures:

- **Acceptance rate by form** - after the session, derive from
  `proposal.status`. If skill-form gets accepted 80% but guidance gets
  rejected 80%, the derive-proposals stage is over-eager on the wrong
  form. Surface as an observation.
- **Reject reasons** - `proposal.reject_reason` is a free-text corpus.
  After the session run:

  ```bash
  ax improve list --status=rejected --json | jq '.[].reject_reason'
  ```

  Look for repeated phrases ("duplicate of existing hook"). When a
  pattern emerges, the derive-proposals stage should dedupe against it
  - tell the user.
- **Verdict surprises** - when the user overrides a suggested verdict,
  note it. Repeated overrides mean the verdict math is biased.

These are observations, not actions. Report in the close-out; don't
write to insight tables.

