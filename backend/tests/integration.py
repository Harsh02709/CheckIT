"""Exercise the actual CLI, socket, worker processes and durable state."""
import http.client
import json
import os
from pathlib import Path
import socket
import sqlite3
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

    def start(self, expected=200, **options):
        self.process = subprocess.Popen(
            [EXE, "serve", "--state", self.state, "--port", str(self.port)], **options)
        self.addCleanup(self.stop)
        for _ in range(100):
            if self.process.poll() is not None:
                self.fail(f"Controller stopped on startup ({self.process.returncode})")
            try:
                health = self.api("/health", code=expected)
                if expected == 200:
                    self.assertEqual(health["platform"], "windows" if os.name == "nt" else "linux")
                    self.assertFalse(health["imports"])
                    self.assertFalse(health["webImports"])
                else:
                    self.assertIn("restart", health["error"])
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
        conn.request("GET" if data is None else "POST", "/api" + path,
                     None if data is None else json.dumps(data),
                     {"Content-Type": "application/json", "X-CheckIT": "1", **headers})
        response = conn.getresponse()
        body = response.read()
        conn.close()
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

    def test_exclusive_listener(self):
        self.start()
        with tempfile.TemporaryDirectory() as other:
            result = subprocess.run(
                [EXE, "serve", "--state", other, "--port", str(self.port)],
                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 2)
        self.assertIn("Cannot bind loopback port", result.stderr)
        self.assertNotIn('"event":"listening"', result.stderr)
        self.assertTrue(self.api("/health")["ok"])
        self.stop()
        self.start()

    def test_reject_ambiguous_requests(self):
        self.start()
        for prefix, issue in [('{"kind":"web",', "Duplicate key"),
                              ('{"manifest":{"test":41.999999999999999999},', "Unsafe JSON number")]:
            request = prefix + json.dumps(BASE)[1:]
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            conn.request("POST", "/api/runs", request,
                         {"Content-Type": "application/json", "X-CheckIT": "1"})
            response = conn.getresponse()
            self.assertEqual(response.status, 400)
            self.assertIn(issue, json.loads(response.read())["error"])
            conn.close()
            path = Path(self.state) / "request.json"
            path.write_text(request)
            cli = subprocess.run([EXE, "compare", "--request", path, "--state", self.state],
                                 capture_output=True, text=True, timeout=5)
            self.assertEqual(cli.returncode, 2)
            self.assertIn(issue, cli.stderr)
        self.assertEqual(self.api("/runs"), [])

    def test_inputs(self):
        self.start()
        for change in ({"kind": "binary"}, {"urls": []}, {"command": "ls"}, {"project": ""}):
            self.api("/runs", BASE | change, 400)
        self.api("/runs", BASE, 403, **{"X-CheckIT": "0"})
        self.api("/runs", BASE, 403, Origin="https://example.org")
        self.api("/runs", code=403, Host="example.org")
        self.api("/runs", BASE | {"scenario": "github"}, 403)
        for scenario in ("zip", "github"):
            self.api("/runs", BASE | {"scenario": scenario, "kind": "web"}, 403)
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

    def running_performance(self):
        manifest = self.api("/manifests/api")
        manifest["performance"].update(count=60, rps=10)
        job = self.api("/runs", BASE | {"manifest": manifest}, 202)
        for _ in range(120):
            run = self.api(f"/runs/{job['id']}")
            if run["stages"] and run["stages"][-1]["name"] == "Performance":
                self.assertEqual(run["stages"][-1]["status"], "RUNNING")
                return run
            time.sleep(.05)
        self.fail("Performance stage did not start")

    def test_interrupt(self):
        self.start()
        active = self.running_performance()
        queued = [self.api("/runs", BASE, 202) for _ in range(4)]
        self.api("/runs", BASE, 429)
        for job in [queued[-1], active]:
            path = f"/runs/{job['id']}/cancel"
            self.api(path, {})
            cancelled = self.until(job, "CANCELLED")
            self.assertEqual(self.api(path, {}), cancelled)
            self.assertEqual(cancelled["checks"], job["checks"])
            if job is active:
                stage = cancelled["stages"][-1]
                self.assertEqual(stage["status"], "CANCELLED")
                self.assertEqual(stage["message"], cancelled["error"])
            self.assertFalse((Path(self.state) / "jobs" / str(job["id"])).exists())
        self.until(queued[0], "RUNNING")
        self.stop()
        self.start()
        for job in queued[:-1]:
            self.assertIn("interrupted", self.until(job, "ERROR")["error"])
        self.assertFalse(list((Path(self.state) / "jobs").iterdir()))

    def test_queued_cancellation_write_failure(self):
        self.start()
        active = self.running_performance()
        queued = self.api("/runs", BASE, 202)
        path = f"/runs/{queued['id']}"
        directory = Path(self.state) / "jobs" / str(queued["id"])
        db = sqlite3.connect(Path(self.state) / "runs.sqlite")
        self.addCleanup(db.close)
        db.execute("""CREATE TRIGGER reject_cancel BEFORE UPDATE OF body ON runs
            WHEN json_extract(NEW.body, '$.status') = 'CANCELLED'
            BEGIN SELECT RAISE(ABORT, 'write unavailable'); END""")
        self.assertIn("restart", self.api(path + "/cancel", {}, 503)["error"])
        self.api("/health", code=503)
        self.api("/runs", BASE, 503)
        # Do not execute the queued input after failing to persist its cancellation.
        self.until(active, "PASS")
        self.assertEqual(self.api(path), queued)
        self.assertTrue((directory / "request.json").exists())
        self.stop()
        db.execute("DROP TRIGGER reject_cancel")
        self.start()
        self.assertIn("interrupted", self.until(queued, "ERROR")["error"])
        self.assertFalse(directory.exists())
        self.until(active, "PASS")

    @unittest.skipIf(os.name == "nt" or os.geteuid() == 0, "Windows or root can remove files from a read-only directory")
    def test_queued_cancellation_cleanup_failure(self):
        self.start()
        self.running_performance()
        queued = self.api("/runs", BASE, 202)
        path = f"/runs/{queued['id']}"
        directory = Path(self.state) / "jobs" / str(queued["id"])
        directory.chmod(0o500)
        try:
            self.assertIn("restart", self.api(path + "/cancel", {}, 503)["error"])
            self.api("/health", code=503)
            self.api("/runs", BASE, 503)
            self.assertEqual(self.api(path)["status"], "CANCELLED")
            self.assertTrue((directory / "request.json").exists())
        finally:
            directory.chmod(0o700)
        self.stop()
        self.start()
        self.assertEqual(self.api(path)["status"], "CANCELLED")
        self.assertFalse(directory.exists())

    def test_preserve_completed_checks_after_interruption(self):
        self.start()
        run = self.running_performance()
        self.assertEqual([s["checkRefs"] for s in run["stages"] if "checkRefs" in s],
                         [[0, 1], [2]])
        self.assertEqual(run["checks"][0]["baseline"]["body"]["id"], 42)
        self.assertNotIn("baseline", self.api("/runs")[0]["checks"][0])
        self.stop()
        self.start()
        recovered = self.until(run, "ERROR")
        self.assertEqual(recovered["checks"], run["checks"])
        self.assertEqual(recovered["stages"][-1]["status"], "ERROR")
        self.assertNotIn("metrics", recovered)

    @unittest.skipIf(os.name == "nt" or os.geteuid() == 0, "Windows or root can write to a read-only directory")
    def test_submission_and_fallback_write_failure(self):
        self.start()
        jobs = Path(self.state) / "jobs"
        db = sqlite3.connect(Path(self.state) / "runs.sqlite")
        self.addCleanup(db.close)
        db.execute("""CREATE TRIGGER reject_error BEFORE UPDATE OF body ON runs
            WHEN json_extract(NEW.body, '$.status') = 'ERROR'
            BEGIN SELECT RAISE(ABORT, 'write unavailable'); END""")
        jobs.chmod(0o500)
        try:
            self.assertIn("restart", self.api("/runs", BASE, 503)["error"])
            self.api("/health", code=503)
            self.api("/runs", BASE, 503)
        finally:
            jobs.chmod(0o700)
        self.stop()
        db.execute("DROP TRIGGER reject_error")
        self.start()
        [record] = self.api("/runs")
        self.assertEqual(record["status"], "ERROR")
        self.assertEqual(record["stages"], [])
        self.assertFalse(list(jobs.iterdir()))

    def test_worker_storage_failure(self):
        self.start()
        database = Path(self.state) / "runs.sqlite"
        # Reject worker writes, including the fallback ERROR, until restart.
        db = sqlite3.connect(database)
        self.addCleanup(db.close)
        trigger = """CREATE TRIGGER reject_status BEFORE UPDATE OF body ON runs
            WHEN json_extract(NEW.body, '$.status') IN ('RUNNING', 'ERROR')
            BEGIN SELECT RAISE(ABORT, 'write unavailable'); END"""
        db.execute(trigger)
        job = self.api("/runs", BASE, 202)
        for _ in range(100):
            if not (Path(self.state) / "jobs" / str(job["id"])).exists():
                break
            time.sleep(.05)
        self.assertIn("restart", self.api("/health", code=503)["error"])
        self.api("/runs", BASE, 503)
        self.stop()
        db.execute("DROP TRIGGER reject_status")
        self.start()
        self.assertEqual(self.until(job, "ERROR")["status"], "ERROR")
        self.stop()

        db.execute(trigger)
        cli = subprocess.run([EXE, "compare", "api", "control", "--state", self.state],
                             capture_output=True, text=True, timeout=10)
        self.assertEqual(cli.returncode, 2)
        self.assertIn("restart", cli.stderr)

    def test_pending_import_cleanup(self):
        self.start()
        job = self.api("/runs", BASE, 202)
        self.stop()
        directory = Path(self.state) / "jobs" / str(job["id"])
        directory.mkdir(exist_ok=True)
        marker = directory / "import"
        marker.touch()
        # The cleanup adapter is unavailable. Retain its marker for recovery.
        self.start(expected=503, env={**os.environ, "PATH": self.state})
        self.assertTrue(marker.exists())
        self.api("/runs", BASE, 503)
        self.assertEqual(self.api("/runs")[0]["status"], "ERROR")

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
