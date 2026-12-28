"""Credential isolation checks without Docker or persistent test credentials."""

import contextlib
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import run
import sandbox
from docker_smoke import bundle
from sources import ImportFailure


class CredentialTest(unittest.TestCase):
    @patch("sandbox.subprocess.run")
    def test_docker_receives_value_only_in_create_environment(self, docker):
        token = secrets.token_urlsafe(32)
        host = secrets.token_urlsafe(32)
        docker.return_value.stdout = "a" * 64
        with patch.dict(os.environ, {sandbox.BEARER_NAME: host}):
            for credential in (None, token):
                docker.reset_mock()
                with sandbox.service(Path("/job"), Path("/job/app"), credential):
                    pass
                create, start = docker.call_args_list
                argv = create.args[0]
                env = create.kwargs["env"]
                self.assertFalse(any(host in arg or token in arg for arg in argv))
                self.assertTrue(env.get(sandbox.BEARER_NAME) == credential)
                self.assertNotIn(sandbox.BEARER_NAME, start.kwargs["env"])
                if credential is None:
                    self.assertNotIn(sandbox.BEARER_NAME, argv)
                    self.assertIn("serve", argv)
                else:
                    self.assertEqual(argv[argv.index(sandbox.BEARER_NAME) - 1], "--env")
                    self.assertIn("serve-bearer", argv)

    @patch("sandbox.subprocess.run")
    def test_no_credential_on_unrelated_operations(self, docker):
        with self.assertRaises(ImportFailure):
            sandbox.command("info", bearer=secrets.token_urlsafe(32))
        with self.assertRaises(ImportFailure):
            sandbox.command("create", bearer="invalid")
        docker.assert_not_called()

    @patch("run.cleanup")
    @patch("run.guard_check")
    @patch("run.probe")
    @patch("run.check_plan")
    @patch("run.service")
    @patch("run.subprocess.run")
    def test_fresh_shared_credential_and_no_persistence(self, runner, service, *_):
        stage_output = io.StringIO()
        issued = []
        service.return_value = contextlib.nullcontext("http://127.0.0.1:5000")
        host = secrets.token_urlsafe(32)

        def inspect(args, **kwargs):
            token = kwargs["env"].get(sandbox.BEARER_NAME)
            issued.append(token)
            self.assertTrue(all(event.args[2] == token for event in service.call_args_list))
            self.assertEqual(service.call_count, 2)
            self.assertFalse(token == host)
            payload = Path(args[-1]).read_text()
            self.assertFalse(host in payload)
            if token is not None:
                self.assertTrue(len(token) == 43)
                self.assertFalse(token in payload or token in str(args))

        runner.side_effect = inspect
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {sandbox.BEARER_NAME: host}):
            work = Path(tmp)
            request = work / "request.json"
            data = {
                "scenario": "zip", "kind": "api", "id": 1, "project": "Protected",
                "manifest": {}, "baselinePath": str(bundle("baseline", work, protected=True)),
                "candidatePath": str(bundle("candidate", work, protected=True)),
            }
            for job in range(1, 4):
                data["id"] = job
                if job > 1:
                    data["manifest"]["authentication"] = "job-bearer"
                request.write_text(json.dumps(data))
                service.reset_mock()
                with contextlib.redirect_stdout(stage_output):
                    run.run(request)
                self.assertTrue(os.environ[sandbox.BEARER_NAME] == host)
            self.assertEqual(len(issued), 3)
            self.assertIsNone(issued[0])
            self.assertTrue(issued[1] and issued[2] and issued[1] != issued[2])
            for token in issued[1:]:
                self.assertFalse(token in stage_output.getvalue())
                self.assertFalse(token in request.read_text())

    def test_protected_fixture_round_trip(self):
        # Exercise the reviewed fixture on a random, loopback-only port.
        script = """
        import { once } from 'node:events';
        import { server } from './adapters/tests/protected.mjs';
        if (!server.listening) await once(server, 'listening');
        const url = 'http://127.0.0.1:' + server.address().port + '/protected';
        try {
          for (const [headers, expected] of [
            [{}, 401],
            [{ authorization: 'Bearer invalid' }, 401],
            [{ authorization: 'Bearer ' + process.env.CHECKIT_TEST_BEARER }, 200],
          ]) {
            const response = await fetch(url, { headers });
            const body = await response.json();
            if (response.status !== expected || body.granted !== (expected === 200))
              throw new Error('Unexpected authorization decision');
          }
        } finally {
          server.close();
        }
        """
        subprocess.run(
            ["node", "--input-type=module", "-e", script], check=True, timeout=10,
            cwd=Path(__file__).resolve().parents[2],
            env={"PATH": os.environ["PATH"], "PORT": "0", sandbox.BEARER_NAME: secrets.token_urlsafe(32)},
        )


if __name__ == "__main__":
    unittest.main()
