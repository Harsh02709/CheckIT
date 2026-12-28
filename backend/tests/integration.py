"""Exercise the actual CLI, socket, worker processes and durable state."""
import http.client
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest

EXE = sys.argv.pop(1)
BASE = {"kind": "api", "project": "Store", "scenario": "control"}


class ControllerTest(unittest.TestCase):
    def setUp(self):
        state = tempfile.TemporaryDirectory()
        self.addCleanup(state.cleanup)
        self.state = state.name
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]

    def start(self):
        self.process = subprocess.Popen([EXE, "serve", "--state", self.state, "--port", str(self.port)])
        self.addCleanup(self.stop)
        for _ in range(100):
            try:
                self.assertFalse(self.api("/health")["imports"])
                return
            except ConnectionRefusedError:
                time.sleep(.05)
        self.fail("HTTP API did not start")

    def stop(self):
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait(5)

    def api(self, path, data=None, code=200, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        self.addCleanup(conn.close)
        conn.request("GET" if data is None else "POST", "/api" + path,
                     None if data is None else json.dumps(data),
                     {"Content-Type": "application/json", "X-CheckIT": "1", **headers})
        response = conn.getresponse()
        body = response.read()
        self.assertEqual(response.status, code, body[:200])
        return json.loads(body)

    def until(self, job, target):
        for _ in range(180):
            run = self.api(f"/runs/{job['id']}")
            if run["status"] == target:
                return run
            if run["status"] not in ("RUNNING", "QUEUED"):
                self.fail((run["status"], run["error"]))
            time.sleep(.08)
        self.fail("Timed out waiting for " + target)

    def test_inputs(self):
        self.start()
        for change in ({"kind": "binary"}, {"urls": []}, {"command": "ls"}, {"project": ""}):
            self.api("/runs", BASE | change, 400)
        self.api("/runs", BASE, 403, **{"X-CheckIT": "0"})
        self.api("/runs", BASE, 403, Origin="https://example.org")
        self.api("/runs", code=403, Host="example.org")
        self.api("/runs", BASE | {"scenario": "github"}, 403)
        self.api("/runs/900", code=404)
        bad = self.api("/runs", BASE | {"manifest": {}}, 202)
        self.assertIn("Manifest", self.until(bad, "ERROR")["error"])

    def test_api(self):
        self.start()
        control = self.api("/runs", BASE, 202)
        result = self.until(control, "PASS")
        self.assertEqual(result["metrics"]["baseline"]["count"], 24)
        self.assertTrue(result["checks"])
        regression = self.api("/runs", BASE | {"scenario": "regression"}, 202)
        report = self.until(regression, "FAIL")
        self.assertEqual({c["category"] for c in report["checks"] if c["status"] == "FAIL"},
                         {"api", "contract"})
        manifest = self.api("/manifests/api")
        manifest["performance"]["count"] = 2
        short = self.api("/runs", BASE | {"manifest": manifest}, 202)
        self.until(short, "INCONCLUSIVE")
        self.assertEqual(len(self.api("/runs")), 3)

    def test_interrupt(self):
        self.start()
        manifest = self.api("/manifests/api")
        manifest["performance"].update(count=60, rps=10)
        active = self.api("/runs", BASE | {"manifest": manifest}, 202)
        self.until(active, "RUNNING")
        queued = [self.api("/runs", BASE, 202) for _ in range(4)]
        self.api("/runs", BASE, 429)
        for job in [queued[-1], active]:
            path = f"/runs/{job['id']}/cancel"
            self.api(path, {})
            self.until(job, "CANCELLED")
            self.assertEqual(self.api(path, {})["status"], "CANCELLED")
        self.until(queued[0], "RUNNING")
        self.stop()
        self.start()
        for job in queued[:-1]:
            self.assertIn("interrupted", self.until(job, "ERROR")["error"])
        self.assertFalse(list((Path(self.state) / "jobs").iterdir()))

    def test_browser(self):
        for scenario, code, status in (("control", 0, "PASS"), ("regression", 1, "FAIL")):
            cmd = [EXE, "compare", "web", scenario, "--state", self.state]
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
            self.assertEqual(result.returncode, code, result.stderr[-1200:])
            report = json.loads(result.stdout)
            self.assertEqual(report["status"], status)
            visual = [c for c in report["checks"] if c["category"] == "visual"]
            self.assertEqual(len(visual), 2)
            for item in visual:
                self.assertEqual(item["status"], status)
                self.assertFalse(item["blocking"])
                self.assertTrue(item["candidate"].startswith("data:image/png;base64,"))
            if code:
                self.assertTrue(any(c["category"] == "browser" and c["status"] == "FAIL"
                                    for c in report["checks"]))


if __name__ == "__main__":
    unittest.main()
