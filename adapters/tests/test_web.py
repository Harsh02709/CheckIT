"""Website import policy tests. No imported page executes on the host."""

import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import run
import sandbox
import sources
import web
from test_adapters import pack


class WebProfileTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.path = self.work / "request.json"
        self.archive = self.work / "site.zip"
        self.archive.write_bytes(pack([("app/index.html", "<h1>One</h1>"), ("app/site.css", "")]))
        self.plan = json.loads(Path("examples/web-baseline/checkit.json").read_text())
        self.job = {"kind": "web", "project": "Rail", "scenario": "zip", "id": 1,
                    "manifest": self.plan, "baselinePath": str(self.archive),
                    "candidatePath": str(self.archive)}
        self.path.write_text(json.dumps(self.job))

    def test_select_only_site_root(self):
        payload = pack([("repo/public/index.html", "Hi"), ("repo/server.mjs", "")],
                       comment=b"a" * 40)
        _, site = sources.extract(payload, self.work / "git", github=True,
                                  subdir="public", kind="web")
        self.assertEqual(list(site.iterdir()), [site / "index.html"])
        with self.assertRaisesRegex(sources.ImportFailure, "index.html"):
            sources.extract(payload, self.work / "wrong", github=True, kind="web")
        with self.assertRaisesRegex(sources.ImportFailure, "server.mjs"):
            sources.extract(self.archive.read_bytes(), self.work / "api", kind="api")

    def test_validate_correct_plan_before_download(self):
        run.check_plan(self.plan, "web")
        with self.assertRaisesRegex(sources.ImportFailure, "Invalid API plan"):
            run.check_plan(self.plan, "api")
        with self.assertRaisesRegex(sources.ImportFailure, "Invalid WEB plan"):
            run.check_plan({**self.plan, "viewports": []}, "web")

    @patch("run.probe")
    @patch("run.cleanup")
    @patch("run.service")
    @patch("run.validate")
    @patch("web.validate")
    @patch("web.command")
    def test_fresh_runtime_and_paired_read_only_mounts(self, command, browser, host,
                                                       service, cleanup, probe):
        inspected = []
        def observe(*args, **kwargs):
            inspected.append(args)
            if args[0] == "run":
                self.assertNotIn("--mount", args)
                return ""
            self.assertEqual(args[0], "create")
            mounts = [args[i+1] for i, arg in enumerate(args) if arg == "--mount"]
            self.assertEqual(len(mounts), 3)
            for mount in mounts:
                self.assertTrue(mount.endswith(",readonly"))
                path = Path(mount.split(",")[1].removeprefix("source="))
                self.assertTrue(path.is_relative_to(self.work))
                if "target=/runtime," in mount:
                    payload = json.loads((path / "plan.json").read_text())
                    self.assertEqual(payload["manifest"], self.plan)
                    self.assertNotIn("baselinePath", payload)
                    self.assertTrue((path / "runners/static.mjs").is_file())
                    self.assertTrue((path / "runners/strict-json.mjs").is_file())
                    self.assertTrue((path / "runners/node_modules/jsonc-parser/package.json").is_file())
                    self.assertTrue((path / "runners/node_modules/playwright/package.json").is_file())
                    self.assertEqual(sorted(p.name for p in path.iterdir()),
                                     ["plan.json", "runners", "schemas"])
                else:
                    self.assertIn("target=/sites/", mount)
                    self.assertTrue((path / "index.html").is_file())
            return "a" * 64

        command.side_effect = observe
        with contextlib.redirect_stdout(io.StringIO()):
            run.run(self.path)
        self.assertEqual(len(inspected), 2)
        for args in inspected:
            for option in ("--read-only", "--network=none", "--user=1000:1000", "--cap-drop=ALL",
                           "--security-opt=no-new-privileges", "--memory=1g", "--memory-swap=1g",
                           "--pids-limit=256", "--cpus=2", "--pull=never", "-i", "https_proxy=",
                           "--log-driver=none", web.IMAGE, web.GUARD):
                self.assertIn(option, args)
            self.assertNotIn("--privileged", args)
            self.assertNotIn("docker.sock", " ".join(args))
        probe.assert_called_once_with(web.IMAGE)
        cleanup.assert_called_once_with(self.work)
        browser.assert_called_once_with("a" * 64)
        service.assert_not_called()
        host.assert_not_called()
        self.assertEqual(set(self.work.iterdir()), {self.archive, self.path})

    @patch("run.probe")
    @patch("run.cleanup")
    @patch("web.stage_runtime")
    @patch("web.command")
    @patch("web.validate")
    def test_guard_failure_blocks_site(self, browser, docker, runtime, cleanup, probe):
        docker.side_effect = sources.ImportFailure("limits unavailable")
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(
                sources.ImportFailure, "preflight failed"):
            run.run(self.path)
        self.assertEqual(docker.call_count, 1)
        browser.assert_not_called()
        cleanup.assert_called_once_with(self.work)

    @patch("web.subprocess.run")
    def test_failed_browser_stops_validation(self, docker):
        for error in (subprocess.CalledProcessError(1, "docker"),
                      subprocess.TimeoutExpired("docker", 110)):
            docker.side_effect = error
            with patch.dict(os.environ, {sandbox.BEARER_NAME: "private"}), self.assertRaises(
                    sources.ImportFailure):
                web.validate("a" * 64)
            self.assertNotIn(sandbox.BEARER_NAME, docker.call_args.kwargs["env"])
            self.assertEqual(docker.call_args.args[0], [*sandbox.DOCKER, "start", "--attach", "a" * 64])


if __name__ == "__main__":
    unittest.main()
