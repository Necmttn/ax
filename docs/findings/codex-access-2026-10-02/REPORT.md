# Codex access investigation: 2 October 2026

The records identify the applied permission profile. They do not identify the client that selects it.
Six sessions receive the managed `:workspace` profile between 07:07:13.929 and 07:07:23.602 UTC.
Their next turns record `workspace-write`, restricted network access, and approval policy `never`.
This occurs before the previously reported 07:11 UTC turn changes.

The current fleet session records `danger-full-access`. Its harmless access probes pass.
This result does not reproduce the earlier restriction or prove that recovery preserves access.
The affected research agent is working. A written probe request waits for its next normal checkpoint.

## Scope and preserved work

The assignment follows `/Users/necmttn/.local/state/agent-control/GOAL.md`.
The installed fleet changes and their recorded 124-test result remain unchanged.
This investigation changes no permission policy, launch option, account setting, credential, or installed program.
It does not edit pane w73:p1's proposal or checkout.
No new agent runs a denied operation. No elevated retry occurs.

Evidence resides in branch `investigate/codex-access-evidence-20261002` in the AX evidence worktree.
The metadata extract contains permission fields, source references, and selected diagnostic errors.
It contains no credential values, account details, environment dump, or raw task text.

## Recorded policy boundary

Each first managed setting has `active_permission_profile.id` equal to `:workspace`.
Each setting permits writes in its runtime checkout, `/tmp`, and `TMPDIR`.
Each setting gives the filesystem root read access and the network restricted access.
The setting explicitly protects the checkout's `.git` path as read-only.
Other protected paths appear in the metadata extract. No credential file content is read.

| Session suffix | First managed setting, UTC | Setting line | Restricted turn line |
| --- | --- | --- | --- |
| `bfb8-0d73e1e102b5` | 07:07:20.519 | 567 | 573 |
| `908a-5238d9f77cf4` | 07:07:17.577 | 1030 | 1036 |
| `85bbf745fac7` | 07:07:23.602 | 193 | 199 |
| `89d4-e69898327dfd` | 07:07:16.121 | 954 | 960 |
| `afee-696c3df50f13` | 07:07:14.830 | 990 | 996 |
| `abfc-1ea53afda6ce` | 07:07:13.929 | 1068 | 1074 |

The complete session identifiers and transcript paths appear in [permission-metadata.json](permission-metadata.json).
`thread_settings_applied` records the selected profile before the turn runs.
The profile's `managed` type does not establish enterprise management or identify the selecting application.
The session metadata's original `source` field does not identify the caller for a later settings change.

Official OpenAI documentation describes the same boundary for `:workspace`: workspace and temporary writes with protected `.git` paths.
See [Permission profiles](https://learn.chatgpt.com/docs/permissions) and [Protected paths](https://learn.chatgpt.com/docs/agent-approvals-security).

## Tool-backed historical failures

The research session is `01a0fac0-6052-7120-afee-696c3df50f13`.
Its transcript records a herdr command failure at line 1022 under the restricted turn policy.
The command output states:

```text
Error: Os { code: 1, kind: PermissionDenied, message: "Operation not permitted" }
```

Its Git command fails at line 1055. The output states:

```text
fatal: Unable to create '/Users/necmttn/Projects/apps/.git/worktrees/cx-research/index.lock': Operation not permitted
```

The Git administration path is outside the research checkout's permitted write root.
The socket path is `/Users/necmttn/.config/herdr/herdr.sock`, outside that checkout.
The profile and these failures agree. They do not prove which client selects the profile.
The herdr output proves command failure. It does not separately identify the denied system call.

The earlier apps session also records an `index.lock` denial at line 261.
Its source and exact error appear in the metadata extract.
The errors come from tool output. They do not come only from model statements.

## Current runtime probes

Session: `01a0fcf6-c4c8-7ce3-af5a-f839b59a21e3`.
Version metadata: Codex `0.160.0`. The local version query returns the same version.
The session's recorded policy is `danger-full-access`, with approval policy `never`.
The session command tool executes the probes at 15:38:32.432210 UTC.

| Boundary | Current observation | Earlier restricted profile |
| --- | --- | --- |
| `/tmp` file create, read, remove | Pass | Permitted by the recorded profile; not freshly tested there |
| `TMPDIR` file create, read, remove | Pass | Permitted by the recorded profile; not freshly tested there |
| Assigned AX checkout file create, read, remove | Pass | Selected checkout writes are permitted; not freshly tested there |
| Git administration directory file create, read, remove | Pass | Research Git `index.lock` creation is denied |
| Shared Git directory file create, read, remove | Pass; same directory in AX | Shared research Git path is outside its write root |
| Existing herdr socket connection | Pass | Research herdr command is denied |

The probe creates only exclusive, uniquely named files. It deletes only those files.
Every created file has `cleanup_ok: true`. No tracked file or Git ref changes.
The socket probe opens and closes a connection. It sends no control command.
The normal `herdr agent get` read also succeeds in the current runtime.
Missing herdr environment variables do not prevent this permitted connection.

Raw results: [current-runtime-probes.json](current-runtime-probes.json).
Probe source: [probe-boundaries.py](probe-boundaries.py).
A successful temporary write does not prove checkout, Git, or socket access.

## Separate denials during investigation

The AX hook denies creation of the probe source on `main` before the file is written.
Its instruction requires a worktree. The investigation follows that instruction without a bypass option.
The exact hook headline is:

```text
BLOCKED: Do not write code while the repo is on 'main'.
```

The code and reports therefore reside in a separate permitted worktree.
The failed code write is not repeated through another tool at the denied path.
Harmless probe markers differ from the denied source file. Their successful writes do not override the branch rule.

A file search also returns operating-system denials for protected Application Support directories.
No retry or access change follows those denials. Those directories are outside this investigation's required probes.
The existence of such denials does not establish the earlier Codex profile-selection cause.

## Reproduction status and remaining cause

The recorded settings change is established. The origin of that change remains unresolved.
The present runtime does not reproduce the restricted profile. This investigation does not change it to force reproduction.
The available daemon log does not contain a caller audit for the relevant settings change.
The local VS Code extension directory is absent at its usual path. No extension implementation establishes the selecting caller.

The batch timing supports a shared settings operation. This is an inference, not proof of its source.
A client default, recovery override, or settings restore remains possible.
Missing permission settings in an earlier user configuration do not prove any of these causes.
No launch flag, account change, or binary replacement is tested.

To identify the selecting client, preserve the next existing settings request and its caller identity if already available.
Do not change the policy to obtain that record. Do not enable secret-bearing request logging.

## Affected-session request

The target is the original research session. Its current herdr pane is `w6J:pT`, named `cx-research`.
The state read reports `working`. No instruction is sent to its prompt.
[PROBE-REQUEST.md](PROBE-REQUEST.md) records the exact permitted request for the apps control owner.
The request remains unsent. This report does not claim that the affected session runs it.
The apps control pane is done, but its prompt contains unsent text. That text remains unchanged.
No probe instruction is submitted to either pane.
The script refuses a session identity mismatch. A different agent cannot provide evidence for this request.
If the affected session now has a different policy, preserve that fact without restoring the restriction.

## Preflight procedure

1. Record the session ID, assigned checkout, timestamp, current permission profile, approval policy, and runtime write roots.
2. Resolve Git administration and shared Git paths with `git rev-parse`. A read does not prove write access.
3. Run one harmless temporary write per required boundary through the same session command tool.
4. Test checkout writes separately from Git metadata writes. Test `/tmp` and `TMPDIR` separately.
5. Test connection to the exact required herdr socket. A present environment variable does not prove access.
6. Record tool denial, errno, missing path, success, and cleanup result separately.
7. Stop assignment when required access fails. Preserve the session, checkout, and exact error.
8. Do not retry a denied operation through elevation, another agent, or an alternate execution path.
9. Repeat this preflight only after a normal resume or an independently authorized state change.

This procedure detects boundaries. It does not change them or complete the overall control goal.

## Verification

The Python source parses successfully. The metadata extract contains six affected sessions.
All four distinct temporary probe files are absent after execution.
The identity check returns exit status 2 before probes when the supplied session differs.
[verification.json](verification.json) records these checks.

---

_Generated with [ax](https://github.com/Necmttn/ax)._
