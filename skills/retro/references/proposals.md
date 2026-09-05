### Step 2 - Triage open proposals

Order open proposals by `frequency` desc. For each, in turn:

1. Run `ax improve show <dedupe_sig> --json` (or reuse the row from
   step 1).
2. Render as 3-5 lines. Example for a skill proposal:

   > **Schema change guardrail** (skill · freq=9 · confidence=high)
   > Hypothesis: schema edits often surface in fix-chains within ~14d.
   > Trigger: fix commits overlap schema files.
   > Behavior: run schema lint + one read/write smoke before edit.

3. Apply the user's existing selection or explicit decision rule. Ask **accept**, **reject**, or **skip** only when the proposal is not covered by that authorization.

4. Branch:
   - **accept** → run `ax improve accept <dedupe_sig>`.
     The default command emits a `.ax/tasks/<id>.md` brief. Report that path. Implement the brief only within the authorized scope; use `--auto-scaffold` only when scaffolding is requested.
   - **reject** → use the user's stated reason or selection rule; ask for a short reason only when it is missing.
     Run `ax improve reject <dedupe_sig> --reason "<reason>"`.
   - **skip** → no command. Move on; the proposal stays open for the
     next retro.

After the loop, summarize: *"Accepted 3, rejected 1, skipped 2."*

