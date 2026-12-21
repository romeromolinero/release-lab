#!/usr/bin/env python3
"""Exercise a running lab. Changes routing twice, retains history and restores the starting slot."""
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request

URL = "http://127.0.0.1:8080"


def check(ok, reason):
    if not ok:
        raise SystemExit("FAIL: " + reason)


def send(path, expected=200, token=None, revision=None):
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if revision is not None:
        headers["If-Match"] = f'"{revision}"'
    method = "POST" if revision is not None else "GET"
    req = urllib.request.Request(URL + path, headers=headers, method=method)
    try:
        response = urllib.request.urlopen(req, timeout=7)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        check(response.status == expected, f"{path} expected {expected}, got {response.status}")
        return json.load(response)


def smoke(key, pause=0):
    before = send("/api/state")
    rev, initial = before["revision"], before["active"]
    other = "green" if initial == "blue" else "blue"
    check(send("/live")["slot"] == initial, "initial route")
    promote = "/api/promote/" + other
    send(promote, 401, None, rev)
    print("PASS  anonymous change denied")
    send(promote, 200, key, rev)
    check(send("/live")["slot"] == other, "promotion")
    print("PASS  switched to", other)
    time.sleep(pause)
    send("/api/rollback", 412, key, rev)
    blocked = send("/api/promote/preview", 503, key, rev + 1)
    check(blocked["outcome"] == "gate_failed", "expected readiness failure")
    check(send("/live")["slot"] == other, "failed gate changed traffic")
    print("PASS  stale revision and unready preview rejected")
    time.sleep(pause)
    send("/api/rollback", 200, key, rev + 1)
    after = send("/api/state")
    check(after["revision"] == rev + 2 and send("/live")["slot"] == initial, "rollback")
    print("PASS  restored", initial, "at revision", rev + 2)


def operator_key():
    if sys.argv[1:] == ["--compose"]:
        key = subprocess.check_output(
            ["docker", "compose", "exec", "-T", "gateway", "cat", "/data/operator.token"], text=True).strip()
    elif sys.argv[1:] == ["--local"]:
        key = Path(".lab/operator.token").read_text().strip()
    else:
        raise SystemExit("Choose --local or --compose. Run only on your own demo.")
    return key


if __name__ == "__main__":
    smoke(operator_key())
