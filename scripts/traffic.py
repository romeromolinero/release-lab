#!/usr/bin/env python3
"""Sample the local data path while exercising a promotion, rejection and rollback."""
from collections import Counter
import contextlib
import json
import sys
import threading
import time
from urllib.request import urlopen

from smoke import URL, check, operator_key, send, smoke


def exercise(key):
    before = send("/api/state")
    initial = before["active"]
    other = "green" if initial == "blue" else "blue"
    rev = before["revision"]
    expected = {rev: initial, rev + 1: other, rev + 2: initial}
    routes = Counter()
    failures = 0
    done = threading.Event()

    def sample():
        nonlocal failures
        while not done.is_set():
            try:
                with urlopen(URL + "/live", timeout=3) as r:
                    revision = int(r.headers["X-Route-Revision"])
                    slot = json.load(r)["slot"]
                    if r.status == 200 and expected.get(revision) == slot:
                        routes[revision] += 1
                    else:
                        failures += 1
            except (OSError, ValueError, KeyError, TypeError):
                failures += 1
            done.wait(.05)

    thread = threading.Thread(target=sample)
    thread.start()
    try:
        time.sleep(.65)
        with contextlib.redirect_stdout(sys.stderr):
            smoke(key, pause=.65)
        time.sleep(.65)
    finally:
        done.set()
        thread.join()
    print(json.dumps({
        "method": "one HTTP reader, 50 ms pause between requests, local loopback",
        "scope": "sample only, not a service-level guarantee",
        "observations": [{"revision": v, "slot": s, "matched": routes[v]} for v, s in expected.items()],
        "failed_or_inconsistent": failures,
        "requests": sum(routes.values()) + failures
    }, indent=2))
    check(failures == 0 and all(routes[v] for v in expected), "missing or inconsistent traffic samples")


if __name__ == "__main__":
    exercise(operator_key())
