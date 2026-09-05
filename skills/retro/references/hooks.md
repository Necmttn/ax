### Step 4 - Hook effectiveness pass (optional)

Only run if the user asked for hook review OR if the initial snapshot found ≥3
blocking errors. Light touch - this section is read-only.

1. Show top hooks from `ax hooks summary --since=7 --tail=20` if not
   already shown.

2. If a hook keeps blocking, inspect a recent invocation. Run
   `ax hooks invocations --command="<hook>" --tail=5` and render.

3. Backtest known feedback cases:

   ```bash
   ax hooks cases enforce-worktree --tail=50 --window=3
   ```

   Treat each backtest result as one case type. Report pass/fail/
   inconclusive counts.

4. Interpretation:
   - A blocking hook error is not automatically bad. If the next few
     agent actions show corrected behavior, it's a useful corrective
     signal.
   - A successful hook is not automatically useful. Look for downstream
     behavior change.
   - `hook_progress` without a terminal success/blocking event is a
     telemetry gap unless correlated with visible behavior.
   - Prefer deterministic backtests over model judgment.
   - To author a NEW guard from a recurring failure: `ax hooks init`, write a `defineHook` hook in `~/.ax/hooks/`, `ax hooks backtest` it against history, then `ax hooks install --providers=claude,codex`.

