"""Black-box HTTP checks. Each class gets disposable state and runs without Internet."""
import concurrent.futures
import json
import os
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from scripts.local import Lab, compile_java, stop


class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        compile_java()
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.lab = Lab(int(os.getenv("TEST_PORT", "18120")), cls.root)
        cls.running = cls.lab.running()
        cls.running.__enter__()
        cls.addClassCleanup(cls.running.__exit__, None, None, None)
        cls.token = (cls.root / "operator.token").read_text().strip()

    def call(self, path, *, method="GET", token=None, revision=None):
        headers = {}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        if revision is not None:
            headers["If-Match"] = f'"{revision}"'
        try:
            response = urlopen(Request(self.lab.url + path, headers=headers, method=method), timeout=5)
        except HTTPError as error:
            response = error
        with response:
            body = response.read().decode()
            self.assertNotIn(self.token, body)
            self.assertNotIn(self.token, str(response.headers))
            if "application/json" in response.headers["Content-Type"]:
                body = json.loads(body)
            return response.status, body, response.headers

    def state(self):
        return self.call("/api/state")[1]

    def post(self, action, revision):
        return self.call("/api/" + action, method="POST", token=self.token, revision=revision)

    def alternative(self, current):
        return "green" if current == "blue" else "blue"

    def test_initial_rollback_requires_previous(self):
        # Use a fresh gateway so the check also works under a shuffled test order.
        path = self.root / "routing.txt"
        gateway = self.lab.children["gateway"]
        stop(gateway)
        saved = path.read_bytes()
        path.unlink()
        try:
            self.lab.start("gateway")
            self.assertEqual(self.post("rollback", 0)[0], 409)
        finally:
            stop(self.lab.children["gateway"])
            path.write_bytes(saved)
            self.lab.start("gateway")

    def test_permissions_and_no_web_access_to_state(self):
        self.assertEqual((self.root / "operator.token").stat().st_mode & 0o777, 0o600)
        for path in ["/operator.token", "/.lab/operator.token", "/routing.txt", "/web/../operator.token"]:
            self.assertEqual(self.call(path)[0], 404)

    def test_access_distinguishes_reader_and_operator(self):
        for value in (None, "invalid"):
            self.assertFalse(self.call("/api/access", token=value)[1]["operator"])
        self.assertTrue(self.call("/api/access", token=self.token)[1]["operator"])

    def test_history_is_bounded_even_during_repeated_failures(self):
        snapshot = self.state()
        for _ in range(51):
            self.assertEqual(self.post("promote/preview", snapshot["revision"])[0], 503)
        after = self.state()
        self.assertEqual(len(after["events"]), 50)
        self.assertTrue(all(e["action"] == "BLOCKED" for e in after["events"]))
        self.assertEqual(after["revision"], snapshot["revision"])

    def test_bad_credentials_cannot_mutate(self):
        original = self.state()
        for token in [None, "bad-token"]:
            for path in ["/api/promote/green", "/api/rollback"]:
                status, _, headers = self.call(path, method="POST", token=token, revision=original["revision"])
                self.assertEqual(status, 401)
                self.assertEqual(headers["WWW-Authenticate"], "Bearer")
        self.assertEqual(self.state()["events"], original["events"])
        self.assertIn("release_lab_unauthorized_writes_total", self.call("/metrics")[1])

    def test_get_cannot_promote(self):
        self.assertEqual(self.call("/api/promote/green", token=self.token)[0], 405)

    def test_unknown_target(self):
        self.assertEqual(self.post("promote/other", self.state()["revision"])[0], 404)

    def test_preconditions(self):
        state = self.state()
        action = "promote/" + state["active"]
        self.assertEqual(self.post(action, None)[0], 428)
        self.assertEqual(self.post(action, state["revision"] + 1)[0], 412)
        self.assertEqual(self.post(action, state["revision"])[0], 409)

    def test_blocked_preview_preserves_active_previous_revision(self):
        before = self.state()
        self.assertEqual(self.post("promote/preview", before["revision"])[0], 503)
        after = self.state()
        for field in ("active", "revision", "previous"):
            self.assertEqual(before[field], after[field])
        self.assertEqual(after["events"][0]["action"], "BLOCKED")
        self.assertEqual(self.call("/live")[1]["slot"], before["active"])

    def test_concurrent_writers_only_one_wins(self):
        before = self.state()
        target = self.alternative(before["active"])
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            writes = [pool.submit(self.post, "promote/" + target, before["revision"]) for _ in range(2)]
        self.assertEqual(sorted(f.result()[0] for f in writes), [200, 412])
        self.assertEqual(self.state()["revision"], before["revision"] + 1)
        self.assertEqual(self.call("/live")[1]["slot"], target)

    def test_promotion_and_rollback_route_real_requests(self):
        before = self.state()
        target = self.alternative(before["active"])
        status, body, _ = self.post("promote/" + target, before["revision"])
        self.assertEqual(status, 200)
        self.assertEqual(self.call("/live")[1]["slot"], target)
        self.assertEqual(self.post("rollback", body["revision"])[0], 200)
        _, live, headers = self.call("/live")
        self.assertEqual(live["slot"], before["active"])
        self.assertEqual(int(headers["X-Route-Revision"]), before["revision"] + 2)

    def test_storage_failure_is_fail_closed(self):
        before = self.state()
        temp = self.root / "routing.tmp"
        temp.mkdir()
        try:
            target = self.alternative(before["active"])
            self.assertEqual(self.post("promote/" + target, before["revision"])[0], 500)
            self.assertEqual(self.state()["events"], before["events"])
            self.assertEqual(self.call("/live")[1]["slot"], before["active"])
        finally:
            temp.rmdir()

    def test_restart_preserves_history_and_token(self):
        before = self.state()
        stop(self.lab.children["gateway"])
        self.lab.start("gateway")
        self.assertEqual(self.state()["events"], before["events"])
        self.assertTrue(self.call("/api/access", token=self.token)[1]["operator"])

    def test_rollback_checks_previous_even_when_down(self):
        before = self.state()
        target = self.alternative(before["active"])
        _, body, _ = self.post("promote/" + target, before["revision"])
        stop(self.lab.children[before["active"]])
        try:
            self.assertEqual(self.post("rollback", body["revision"])[0], 503)
            self.assertEqual(self.call("/live")[1]["slot"], target)
        finally:
            self.lab.start(before["active"])

    def test_active_outage_and_recovery(self):
        active = self.state()["active"]
        stop(self.lab.children[active])
        try:
            self.assertEqual(self.call("/live")[0], 503)
            self.assertEqual(self.call("/healthz")[0], 200)
        finally:
            self.lab.start(active)
        self.assertEqual(self.call("/live")[0], 200)

    def test_security_headers_and_static_assets(self):
        for path in ["/", "/app.css", "/app.js", "/api/state", "/live"]:
            status, _, headers = self.call(path)
            self.assertEqual(status, 200)
            self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")


if __name__ == "__main__":
    unittest.main()
