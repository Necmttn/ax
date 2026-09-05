### Step 3 - Verdict review

For each experiment whose latest checkpoint is unlocked
(`locked_verdict IS NONE`), in age order:

1. Run `ax improve verdict <dedupe_sig>` to fetch the experiment +
   checkpoint history.

2. Render the most recent checkpoint as 2-3 lines:

   > **Schema change guardrail** - t+30 checkpoint
   > 12 opportunities in window, 8 addressed (66%). Suggested: **adopted**.

3. Apply an explicitly authorized verdict or decision rule. Otherwise ask the user to confirm the suggested verdict or choose:
   - `adopted` (artifact is doing real work)
   - `ignored` (user wrote it but never invoked it)
   - `regressed` (it made things worse)
   - `partial` (mixed signal)
   - `no_longer_needed` (pattern self-resolved; trigger stopped firing)

4. Run `ax improve verdict <dedupe_sig> --set <verdict>` to lock it.

