"""Exercise the actual portable Windows ZIP from a clean directory without Node on PATH."""

from hashlib import sha256
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "build/CheckIT-windows-x86_64.zip"


@unittest.skipUnless(os.name == "nt", "Requires a native Windows runner")
class WindowsPackage(unittest.TestCase):
    def test_distribution(self):
        digest = sha256(ARCHIVE.read_bytes()).hexdigest()
        self.assertEqual(Path(str(ARCHIVE) + ".sha256").read_text().strip(), f"{digest}  {ARCHIVE.name}")
        with tempfile.TemporaryDirectory(prefix="CheckIT test ") as temp:
            folder = Path(temp) / "Local edition 参考"
            with ZipFile(ARCHIVE) as package:
                self.assertIsNone(package.testzip())
                package.extractall(folder)
            app = folder / "CheckIT"
            revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
            self.assertEqual((app / "REVISION").read_text().strip(), revision)
            for name in ("checkit.exe", "Install browser.cmd", "node.exe", "apps/web/dist/index.html",
                         "licenses/node.txt", "licenses/native.txt", "runners/node_modules/playwright/cli.js"):
                self.assertTrue((app / name).is_file(), name)
            for name in ("reports", ".git", ".env", ".checkit", "adapters", "apps/web/node_modules"):
                self.assertFalse((app / name).exists(), name)
            env = dict(os.environ, PATH=str(Path(os.environ["SystemRoot"]) / "System32"))
            # Run the shipped double-click helper, including its final key prompt.
            subprocess.run([os.environ["COMSPEC"], "/D", "/C", "call", "Install browser.cmd"],
                           check=True, cwd=app, env=env, input=b"\r\n", timeout=180)
            env["LOCALAPPDATA"] = str(folder / "private profile")
            env["PLAYWRIGHT_BROWSERS_PATH"] = os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or str(
                Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
            options = dict(cwd=temp, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8")
            exe = app / "checkit.exe"
            for flag in ("--trusted-imports", "--trusted-web-imports"):
                result = subprocess.run([exe, "serve", flag], timeout=10, **options)
                self.assertEqual(result.returncode, 2)
                self.assertIn("Linux", result.stderr)
            for kind, scenario, expected in [("api", "control", "PASS"), ("web", "regression", "FAIL")]:
                result = subprocess.run([exe, "compare", kind, scenario], timeout=135, **options)
                self.assertEqual(result.returncode, int(expected == "FAIL"), result.stderr[-1200:])
                report = json.loads(result.stdout)
                self.assertEqual(report["status"], expected)
                self.assertTrue(report["checks"])
                if kind == "web":
                    self.assertTrue(any(c.get("traces", {}).get("candidate") for c in report["checks"]))
            self.assertTrue((Path(env["LOCALAPPDATA"]) / "CheckIT" / "runs.sqlite").is_file())
            self.assertFalse((app / ".checkit").exists())
            self.verify_dashboard(exe, options)
            if os.environ.get("GITHUB_ACTIONS") == "true":
                # The system browser inherits LOCALAPPDATA and outlives the app.
                # Keep its profile on the disposable runner, outside the test ZIP.
                profile = Path(os.environ["LOCALAPPDATA"])
                self.assertFalse((profile / "CheckIT").exists(), "Expected a clean runner profile")
                launch_env = dict(env, LOCALAPPDATA=str(profile))
                self.verify_dashboard(exe, dict(options, env=launch_env), default_launch=True)
                self.assertTrue((profile / "CheckIT" / "runs.sqlite").is_file())

    def verify_dashboard(self, exe, options, default_launch=False):
        port = 3000
        if not default_launch:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]

        def get(path):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                conn.request("GET", path)
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                return response.read()
            finally:
                conn.close()

        command = [exe] if default_launch else [exe, "serve", "--port", str(port)]
        with subprocess.Popen(command, **options) as process:
            try:
                for _ in range(20):
                    if process.poll() is not None:
                        self.fail(process.stderr.read())
                    try:
                        health = json.loads(get("/api/health"))
                        break
                    except ConnectionRefusedError:
                        time.sleep(.1)
                else:
                    self.fail("Windows dashboard did not start")
                self.assertTrue(health["ok"])
                self.assertEqual(health["platform"], "windows")
                self.assertFalse(health["imports"] or health["webImports"])
                expected = [] if default_launch else ["FAIL", "PASS"]
                self.assertEqual([job["status"] for job in json.loads(get("/api/runs"))], expected)
                self.assertIn(b"CheckIT", get("/"))
                self.assertGreater(len(get("/index.js")), 1024)
            finally:
                if process.poll() is None:
                    process.kill()


if __name__ == "__main__":
    unittest.main()
