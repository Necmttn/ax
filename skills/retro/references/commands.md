## CLI reference Claude calls

```bash
ax improve list [--form=skill|subagent|hook|guidance|automation] \
                [--status=open|accepted|rejected|superseded|all] [--json]
ax improve show <dedupe_sig> [--json]
ax improve accept <dedupe_sig> [--auto-scaffold] [--with-agent]
ax improve reject <dedupe_sig> --reason "<text>"
ax improve verdict [<dedupe_sig>] [--set <verdict>] [--json]
ax improve checkpoint [--force]
ax improve reset --yes                     # destructive; only when user requests

ax retro pending [--since=N] [--idle-min=N] [--json]   # Step 0 backlog
ax retro brief --session=<id> [--out-dir=<path>] [--json]
ax retro emit --session=<id> [--source=<src>] [--from-file=<json>]
ax retro list [--since=N] [--limit=N] [--json]

ax hooks summary [--since=N] [--tail=N]
ax hooks invocations [--command="<name>"] [--tail=N]
ax hooks cases <case-name> [--tail=N] [--window=N]
```

Check `ax improve accept --help` for the installed version before selecting scaffold options. Preserve existing files and the user's authorization.

`reset --yes` wipes ALL proposal/experiment/checkpoint state. NEVER run
without explicit user confirmation in this session.

## Failure modes

- `ax improve list` returns empty → report the empty queue and check freshness. If a refresh is within the authorized task, run `ax ingest --derive-only` once and retry. An empty queue alone does not establish missing evidence or permission for a refresh.
- `ax improve accept` reports `scaffold_exists` → ask the user if they
  want `--force` or to abandon.
- `ax improve verdict --set` reports `verdict_locked` → that experiment
  is already finalized; show the locked value and move on.
- `ax hooks summary` returns nothing → retry with `--since=30`; if
  still empty, the hook telemetry pipeline is idle, surface as a TODO.
- Read/query error → tell the user to check `docs/development.md#setup`
  (`AX_DUCKDB_DYLIB`).

## Anti-patterns

- Don't dump raw JSON. Render summaries.
- Accept only proposals selected by the user or covered by an explicit selection rule. Reuse that authorization; do not ask for approval again for the same action.
- Don't write to `~/.claude/skills/` directly. The CLI handles that.
- Don't propose deleting a scaffolded SKILL.md mid-retro; that's a
  separate cleanup task.
- Don't auto-implement experiments from the hook pass. Recommendations
  only; the user decides + commits.
