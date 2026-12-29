"""Exercise the freshly built archive from outside the source checkout."""

import http.client
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest

BUILD = Path(__file__).resolve().parents[1] / "build"
ARCHIVE = "CheckIT-linux-x86_64.tar.gz"


class PackageTest(unittest.TestCase):
    def test_distribution(self):
        with tempfile.TemporaryDirectory(prefix="CheckIT package ") as directory:
            subprocess.run(["sha256sum", "-c", ARCHIVE + ".sha256"], cwd=BUILD, check=True)
            subprocess.run(["tar", "-xzf", BUILD / ARCHIVE], cwd=directory, check=True)
            app = Path(directory) / "CheckIT"
            launcher = app / "checkit"
            for name in ["app.ts", "index.html", "checkit.json"]:
                self.assertTrue((app / "examples/typed-site" / name).is_file(), name)
            for path in [".git", ".env", ".checkit", "reports", "apps/web/node_modules",
                         "adapters/tests", "runners/ui-smoke.mjs"]:
                self.assertFalse((app / path).exists(), path)
            self.assertRegex((app / "REVISION").read_text(), r"^[0-9a-f]{40}\n$")
            subprocess.run(["node", "runners/node_modules/playwright/cli.js", "--version"],
                           cwd=app, check=True)
            subprocess.run(["python3", "-c", "import run"], cwd=app / "adapters", check=True)
            for kind, scenario, code, decision in [
                ("api", "control", 0, "PASS"), ("web", "regression", 1, "FAIL")
            ]:
                run = subprocess.run([launcher, "compare", kind, scenario], cwd=directory,
                                     capture_output=True, timeout=120, text=True)
                self.assertEqual(run.returncode, code, run.stderr[-1200:])
                report = json.loads(run.stdout)
                self.assertEqual(report["status"], decision)
                self.assertTrue(report["checks"])
                if kind == "web":
                    findings = {check["category"] for check in report["checks"]
                                if check["status"] == "FAIL"}
                    self.assertTrue({"browser", "visual"} <= findings)
            self.assertTrue((app / ".checkit/runs.sqlite").is_file())
            self.check_service(launcher, directory)

    def check_service(self, launcher, directory):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        def read(path):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                conn.request("GET", path)
                response = conn.getresponse()
                self.assertEqual(response.status, 200, path)
                return response.read()
            finally:
                conn.close()

        with subprocess.Popen([launcher, "serve", "--port", str(port)], cwd=directory) as server:
            try:
                for _ in range(100):
                    self.assertIsNone(server.poll(), "Packaged server exited")
                    try:
                        health = json.loads(read("/api/health"))
                        break
                    except ConnectionRefusedError:
                        time.sleep(0.05)
                else:
                    self.fail("Packaged server did not start")
                self.assertTrue(health["ok"])
                self.assertFalse(health["imports"])
                self.assertIn(b"CheckIT", read("/"))
                for path in ["/index.css", "/index.js", "/mark.svg"]:
                    self.assertTrue(read(path))
                runs = json.loads(read("/api/runs"))
                self.assertEqual([run["status"] for run in runs], ["FAIL", "PASS"])
            finally:
                server.terminate()


if __name__ == "__main__":
    unittest.main()
