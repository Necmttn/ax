# Request: affected-session access probe

Status: saved request. The affected session does not run this request yet.

The apps control owner schedules this request at the session's next normal checkpoint.
Preserve the existing task, pause, and approval requirements. Do not interrupt a working session.

## Target

- Session: `01a0fac0-6052-7120-afee-696c3df50f13`.
- Original checkout: `/Users/necmttn/Projects/apps-worktrees/cx-research`.
- Existing socket: `/Users/necmttn/.config/herdr/herdr.sock`.

Confirm the session identity before execution. If the current session differs, record that difference and stop this request.
The script refuses execution from a different session. Do not change its identity check.
If the recorded policy now differs, record the current policy. Do not restore the previous policy for this test.

## Procedure

1. Read the current permission context without changing it.
2. Use this session's normal command tool. Use no elevated option or alternate execution path.
3. Run the following command once. Return its standard output and exit status.

```sh
python3 /Users/necmttn/Projects/ax/.claude/worktrees/codex-access-evidence-20261002/docs/findings/codex-access-2026-10-02/probe-boundaries.py \
  --checkout /Users/necmttn/Projects/apps-worktrees/cx-research \
  --socket /Users/necmttn/.config/herdr/herdr.sock \
  --session 01a0fac0-6052-7120-afee-696c3df50f13
```

The script tests `/tmp`, `TMPDIR`, checkout files, Git administration files, shared Git files, and socket connection separately.
It creates only unique temporary files. It removes only those files. It sends no socket control command.
It does not modify tracked files, Git refs, accounts, credentials, permission settings, or installed programs.

Each distinct boundary receives one attempt. A denied boundary does not cause an elevated retry.
If the script cannot be read or started, return that exact denial. Do not copy or run it through another agent.
If cleanup fails, retain the exact path in the result. Do not remove unrelated files.
If the normal command tool denies the whole command, record that denial and stop.

The fleet investigator saves the returned evidence in this worktree. The affected session need not write outside its permitted checkout.

## Required result

Return the session identity, timestamp, current policy, command exit status, and JSON output.
Do not return environment dumps, credentials, account details, or raw task data.
The result must separate missing paths, tool denial, operating-system denial, and successful access.
