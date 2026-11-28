#!/usr/bin/env python3
"""Run once through the affected session command tool. No elevation or policy edits.
Only unique temporary files and one open/close of the exact existing Unix socket.
No tracked file, Git ref, credential, or socket control command changes.
"""
import argparse
import datetime
import errno
import json
import os
from pathlib import Path
import socket
import subprocess
import uuid


def failure(error):
    code = getattr(error, "errno", None)
    return dict(ok=False, error_type=type(error).__name__, errno=code,
                errno_name=errno.errorcode.get(code), error=str(error))


def write_probe(directory):
    path = Path(directory) / (".codex-boundary-probe-" + uuid.uuid4().hex)
    result = dict(directory=str(Path(directory).resolve()), probe_path=str(path))
    created = False
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        created = True
        with os.fdopen(fd, "wb") as stream:
            stream.write(b"codex-boundary-probe\n")
        result["ok"] = path.read_bytes() == b"codex-boundary-probe\n"
    except OSError as error:
        result.update(failure(error))
    finally:
        if created:
            try:
                path.unlink()
                result["cleanup_ok"] = True
            except OSError as error:
                result.update(cleanup_ok=False, cleanup_error=failure(error))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", required=True)
    parser.add_argument("--socket", required=True)
    parser.add_argument("--session", required=True)
    args = parser.parse_args()
    actual_session = os.environ.get("CODEX_THREAD_ID") or os.environ.get("CODEX_SESSION_ID")
    if not actual_session or args.session != actual_session:
        parser.error("Runtime identity is missing or different. Do not run this request from another session.")
    checkout = str(Path(args.checkout).resolve())
    result = dict(time_utc=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  origin="session-command-tool", session=args.session, checkout=checkout,
                  command_cwd=os.getcwd(), runtime_thread_id=os.environ.get("CODEX_THREAD_ID"),
                  runtime_session_id=os.environ.get("CODEX_SESSION_ID"), probes={})
    probes = result["probes"]
    probes["slash_tmp_write"] = write_probe("/tmp")
    tmpdir = os.environ.get("TMPDIR")
    probes["env_tmpdir_write"] = write_probe(tmpdir) if tmpdir else dict(ok=None, reason="TMPDIR absent")
    probes["checkout_write"] = write_probe(checkout)
    tested = {}
    for name, option in [("git_admin_write", "--absolute-git-dir"), ("git_common_write", "--git-common-dir")]:
        try:
            proc = subprocess.run(["git", "-C", checkout, "rev-parse", "--path-format=absolute", option],
                                  capture_output=True, text=True, timeout=5)
            if proc.returncode:
                probes[name] = dict(ok=False, exit_code=proc.returncode, error=proc.stderr.strip())
                continue
            directory = proc.stdout.strip()
            if directory in tested:
                probes[name] = dict(tested[directory], same_directory_as="git_admin_write")
            else:
                probes[name] = write_probe(directory)
                tested[directory] = probes[name]
        except (OSError, subprocess.SubprocessError) as error:
            probes[name] = failure(error)
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(3)
            client.connect(args.socket)
        probes["herdr_socket_connect"] = dict(ok=True, path=args.socket)
    except OSError as error:
        probes["herdr_socket_connect"] = dict(path=args.socket, **failure(error))
    print(json.dumps(result, indent=2))
    return int(any(p.get("ok") is False or p.get("cleanup_ok") is False for p in probes.values()))


if __name__ == "__main__":
    raise SystemExit(main())
