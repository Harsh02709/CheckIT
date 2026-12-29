import contextlib
import io
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import call, patch
import urllib.error
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import run
import sandbox
import sources
from sources import ImportFailure


def pack(entries, *, comment=b""):
    blob = io.BytesIO()
    with zipfile.ZipFile(blob, "w", compression=zipfile.ZIP_DEFLATED) as zipped:
        for name, content in entries:
            zipped.writestr(name, content)
        zipped.comment = comment
    return blob.getvalue()


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.destination = Path(temporary.name) / "project"

    def test_codeload(self):
        archive = pack([("app/", ""), ("app/server.mjs", "import 'node:fs'"),
                        ("app/src/config.json", "{}")], comment=b"a" * 40)
        commit, project = sources.extract(archive, self.destination, github=True)
        self.assertEqual(commit, "a" * 40)
        self.assertEqual(project, self.destination)
        self.assertEqual((self.destination / "src/config.json").read_text(), "{}")

    def test_select_project_directory(self):
        archive = pack([("repo/server.mjs", "root"), ("repo/src/api/server.mjs", "subdir")],
                       comment=b"a" * 40)
        commit, project = sources.extract(archive, self.destination, github=True, subdir="src/api")
        self.assertEqual(commit, "a" * 40)
        self.assertEqual(project, self.destination / "src/api")
        self.assertEqual((project / "server.mjs").read_text(), "subdir")
        with self.assertRaisesRegex(ImportFailure, "not found"):
            sources.extract(archive, self.destination / "missing", github=True, subdir="src/bad")
        with self.assertRaisesRegex(ImportFailure, "Only GitHub"):
            sources.extract(archive, self.destination / "wrong", subdir="src/api")

    def test_invalid_directory_inputs(self):
        for name in ["..", "a/../b", "a..b", ".ssh", "/root", "a//b", "a/", "x/./b",
                     "a\\b", "a?b", "x%2Fy", "", "a,b", "a\x00b", "a" * 121,
                     "a/" * 12 + "z", "🚀", None, 42, {}]:
            with self.subTest(name=name), self.assertRaises(ImportFailure):
                sources.check_root_name(name)

    def test_project_directory_does_not_hide_unsafe_entries(self):
        for location in ["repo/selected", "repo/elsewhere"]:
            link = zipfile.ZipInfo(location)
            link.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive = pack([("repo/selected/server.mjs", "ok"), (link, "../outside")],
                           comment=b"a" * 40)
            with self.subTest(location=location), self.assertRaisesRegex(ImportFailure, "regular files"):
                sources.extract(archive, self.destination, github=True, subdir="selected")

    def test_reject_mismatched_github_commit(self):
        archive = pack([("project/server.mjs", "ok")], comment=b"a" * 40)
        with self.assertRaisesRegex(ImportFailure, "requested commit"):
            sources.extract(archive, self.destination, github=True, ref="b" * 40)

    def test_implicit_directory_limit(self):
        archive = pack([("server.mjs", "ok")] + [(f"{i}/a/b", "") for i in range(350)])
        with self.assertRaisesRegex(ImportFailure, "total files"):
            sources.extract(archive, self.destination)

    def test_malformed_inputs(self):
        link, dev = zipfile.ZipInfo("link"), zipfile.ZipInfo("device")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        dev.external_attr = (stat.S_IFCHR | 0o600) << 16
        unsafe = ["../outside", "dir/../../escape", "/abs", "C:/windows",
                  "dir//target", "a/./b", "file\\..\\outside", ".git/hooks/post-checkout",
                  "src/.env.local", "node_modules/server", link, dev, "SERVER.MJS"]
        for i, path in enumerate(unsafe):
            with self.subTest(path=path), self.assertRaises(ImportFailure):
                dest = self.destination.with_name(f"case-{i}")
                sources.extract(pack([("server.mjs", "ok"), (path, "bad")]), dest)
        self.assertFalse((self.destination.parent / "outside").exists())

    def test_oversized_and_corrupt_archives(self):
        body = pack([("server.mjs", "ok")])
        invalid = [
            pack([("server.mjs", b"a" * (sources.UNPACKED_LIMIT + 1))]),
            pack([(str(i), "") for i in range(sources.FILE_LIMIT + 1)]),
            b"a" * (sources.ARCHIVE_LIMIT + 1),
            b"invalid",
            body[:-10],
            pack([("app.js", "wrong entrypoint")]),
        ]
        for i, data in enumerate(invalid):
            with self.subTest(i=i), self.assertRaises(ImportFailure):
                sources.extract(data, self.destination.with_name(f"case-{i}"))

    def test_crc_mismatch(self):
        archive = bytearray(pack([("server.mjs", "payload")]))
        archive[archive.index(b"PK\x01\x02") + 16] ^= 1
        with self.assertRaises(ImportFailure):
            sources.extract(archive, self.destination)

    def test_ingest(self):
        archive = pack([("server.mjs", "ok")])
        self.destination.write_bytes(archive)
        args = {"scenario": "zip", "baselinePath": str(self.destination)}
        body, digest = sources.ingest(args, "baseline")
        self.assertEqual(archive, body)
        self.assertEqual(len(digest), 64)
        shortcut = self.destination.with_name("shortcut")
        shortcut.symlink_to(self.destination)
        with self.assertRaises(ImportFailure):
            sources.ingest({**args, "baselinePath": str(shortcut)}, "baseline")

    @patch("sources.urllib.request.build_opener")
    def test_unavailable_github(self, opener):
        opener.return_value.open.side_effect = urllib.error.URLError("404")
        for repo, ref in [("https://x.org", "main"), ("x/..", "test"),
                          ("x/y", "foo?query"), ("x/y", "../foo"), ("x/y", "#main")]:
            with self.assertRaises(ImportFailure):
                sources.github_archive(repo, ref)
        opener.assert_not_called()
        with self.assertRaisesRegex(ImportFailure, "Could not download"):
            sources.github_archive("example/project", "release/1")
        opener.return_value.open.assert_called_once_with(
            "https://codeload.github.com/example/project/zip/release/1", timeout=8)


class IsolationTest(unittest.TestCase):
    @patch("sandbox.command")
    def test_fail_closed(self, command):
        command.return_value = "linux 2 none false false"
        with self.assertRaisesRegex(ImportFailure, "cgroup"):
            sandbox.probe()
        command.side_effect = ["linux 2 systemd true true", ImportFailure("missing")]
        with self.assertRaisesRegex(ImportFailure, "Missing trusted runtime"):
            sandbox.probe()

    @patch("sandbox.command")
    def test_created_container_needs_explicit_start(self, command):
        command.side_effect = ["a" * 64, ImportFailure("start failed")]
        with self.assertRaisesRegex(ImportFailure, "start failed"):
            with sandbox.service(Path("/job"), Path("/job/app")):
                self.fail("No endpoint should be issued after a failed start")
        self.assertEqual(command.call_args_list[0].args[0], "create")
        self.assertIn(sandbox.GUARD, command.call_args_list[0].args)
        self.assertEqual(command.call_args_list[1], call("start", "a" * 64, timeout=15))

    @patch("sandbox.command")
    def test_labelled_cleanup(self, command):
        job = Path("/workspace/checkit/job-1")
        command.side_effect = ["a" * 64, ""]
        sandbox.cleanup(job)
        self.assertEqual(command.call_args_list, [
            call("ps", "--all", "--quiet", "--no-trunc", "--filter",
                 "label=" + sandbox.labels(job)[0], "--filter", "label=" +
                 sandbox.labels(job)[1], timeout=2),
            call("rm", "--force", "a" * 64, timeout=3),
        ])
        self.assertNotEqual(sandbox.labels(job), sandbox.labels(job.parent))

    def test_container_options(self):
        args = sandbox.options(Path("job"))
        for arg in ["--network=none", "--read-only", "--cap-drop=ALL",
                    "--pids-limit=48", "--memory=192m", "--cpus=0.5",
                    "--user=1000:1000", "--security-opt=no-new-privileges",
                    "https_proxy=", "HTTP_PROXY=", "all_proxy="]:
            self.assertIn(arg, args)
        self.assertNotIn("--privileged", args)
        self.assertNotIn("docker.sock", " ".join(args))

    @patch("run.validate")
    @patch("run.cleanup")
    @patch("run.service")
    @patch("run.guard_check")
    @patch("run.probe")
    @patch("run.check_plan")
    @patch("run.ingest")
    def test_mount_only_selected_roots(self, ingest, check_plan, probe, guard, service,
                                       cleanup, validate):
        archive = pack([("repo/server.mjs", "unselected"), ("repo/src/a/server.mjs", "a"),
                        ("repo/src/b/server.mjs", "b")], comment=b"a" * 40)
        ingest.return_value = (archive, "b" * 64)
        service.side_effect = lambda job, root, bearer: contextlib.nullcontext(root.name)
        with tempfile.TemporaryDirectory() as tmp:
            request = Path(tmp) / "request.json"
            request.write_text(json.dumps({
                "scenario": "github", "kind": "api", "manifest": {},
                "baselineRoot": "src/a", "candidateRoot": "src/b",
            }))
            with contextlib.redirect_stdout(io.StringIO()) as events:
                run.run(request)
        stages = [json.loads(line)["stage"] for line in events.getvalue().splitlines()]
        passed = {s["name"]: s for s in stages if s["status"] == "PASS"}
        self.assertEqual(passed["Archive extraction"]["commits"],
                         {"baseline": "a" * 40, "candidate": "a" * 40})
        self.assertEqual(passed["Source intake"]["archiveDigests"],
                         {"baseline": "b" * 64, "candidate": "b" * 64})
        self.assertTrue(all("archiveDigests" not in s and "commits" not in s
                            for s in stages if s["status"] == "RUNNING"))
        mounted = [event.args[1].parts[-3:] for event in service.call_args_list]
        self.assertEqual(mounted, [("baseline", "src", "a"), ("candidate", "src", "b")])
        self.assertEqual(validate.call_args.args[2], ["a", "b"])

    @patch("run.cleanup")
    @patch("run.service")
    @patch("run.guard_check")
    @patch("run.probe")
    @patch("run.check_plan")
    def test_failed_preflight_cleans_up(self, check_plan, probe, guard, service, cleanup):
        guard.side_effect = ImportFailure("isolation failed")
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "source.zip"
            archive.write_bytes(pack([("server.mjs", "oops")]))
            request = Path(tmp) / "request.json"
            request.write_text(json.dumps({
                "scenario": "zip", "kind": "api", "manifest": {},
                "baselinePath": str(archive), "candidatePath": str(archive),
            }))
            stream = io.StringIO()
            with contextlib.redirect_stdout(stream), self.assertRaises(ImportFailure):
                run.run(request)
            last = json.loads(stream.getvalue().splitlines()[-1])
            self.assertEqual(last["stage"]["status"], "ERROR")
            self.assertEqual(set(Path(tmp).iterdir()), {request, archive})
            cleanup.assert_called_once_with(Path(tmp))
            service.assert_not_called()

    @patch("run.probe")
    @patch("run.ingest")
    @patch("run.subprocess.run")
    def test_bad_plan_precedes_download_and_startup(self, validator, ingest, probe):
        validator.return_value.returncode = 2
        validator.return_value.stdout = "Invalid manifest"
        with tempfile.TemporaryDirectory() as tmp:
            request = Path(tmp) / "request.json"
            request.write_text(json.dumps({"kind": "api", "manifest": {}, "scenario": "github"}))
            with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(
                    ImportFailure, "Invalid API plan"):
                run.run(request)
            probe.assert_not_called()
            ingest.assert_not_called()

    @patch("run.probe")
    def test_reject_missing_browser_plan(self, probe):
        with tempfile.TemporaryDirectory() as tmp:
            request = Path(tmp) / "request.json"
            request.write_text(json.dumps({"kind": "web", "manifest": {}}))
            with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(ImportFailure):
                run.run(request)
            probe.assert_not_called()


if __name__ == "__main__":
    unittest.main()
