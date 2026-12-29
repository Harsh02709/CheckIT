"""Trusted imports. Invoked by the controller in a private per-job directory."""

from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import tempfile
import time

import web
from sandbox import BEARER_NAME, cleanup, guard_check, probe, service
from sources import check_root_name, extract, ingest, ImportFailure


CHECK_PLAN = """
import { readFileSync } from 'node:fs';
import { validatePlan } from './runners/plan.mjs';

try {
  validatePlan(JSON.parse(readFileSync(0, 'utf8')), process.argv[1]);
} catch (error) {
  process.stdout.write(String(error.message).slice(0, 240));
  process.exitCode = 2;
}
"""


def check_plan(manifest, kind="api"):
    """Use the runner's exact schema and constraints before any source is run."""
    try:
        result = subprocess.run(
            ["node", "--input-type=module", "-e", CHECK_PLAN, kind],
            input=json.dumps(manifest), text=True, capture_output=True,
            env={"PATH": os.environ["PATH"]}, timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ImportFailure("Cannot launch the manifest validator") from exc
    if result.returncode == 2 and result.stdout:
        raise ImportFailure(f"Invalid {kind.upper()} plan: " + " ".join(result.stdout.split())[:240])
    if result.returncode:
        raise ImportFailure("Manifest validator failed. Install the runner dependencies")


@contextmanager
def stage(name, **metadata):
    started = time.monotonic()

    def emit(status, message):
        elapsed = round((time.monotonic() - started) * 1000)
        event = {"name": name, "message": message, "durationMs": elapsed, "status": status}
        if status == "PASS":
            event.update(metadata)
        print(json.dumps({"stage": event}), flush=True)

    emit("RUNNING", "")
    notes = []
    try:
        yield notes
    except Exception as exc:
        emit("ERROR", str(exc) if isinstance(exc, ImportFailure) else "Import failed")
        raise
    emit("PASS", " · ".join(notes))


def validate(request_file, request, urls, bearer=None):
    test = {name: request[name] for name in ("kind", "project", "scenario", "manifest", "id")}
    test["urls"] = urls
    with request_file.open("x") as dest:
        json.dump(test, dest)
    env = {"PATH": os.environ["PATH"]}
    if bearer is not None:
        env[BEARER_NAME] = bearer
    try:
        subprocess.run(
            ["node", "runners/run.mjs", request_file], check=True, timeout=80,
            env=env, stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL if bearer is not None else None,
        )
    except subprocess.TimeoutExpired as exc:
        raise ImportFailure("Imported comparison timed out") from exc
    except subprocess.CalledProcessError as exc:
        raise ImportFailure("The comparison runner failed") from exc


def run(path):
    job = path.parent
    with stage("Import configuration") as notes:
        request = json.loads(path.read_text())
        kind = request["kind"]
        if kind not in ("api", "web") or not isinstance(request.get("manifest"), dict):
            raise ImportFailure("An API or website manifest is required")
        website = kind == "web"
        for key in ("baselineRoot", "candidateRoot"):
            if key in request:
                if request["scenario"] != "github":
                    raise ImportFailure("Only GitHub snapshots support project directories")
                check_root_name(request[key])
        check_plan(request["manifest"], kind)
        notes.append(f"Validated {kind.upper()} manifest before source preparation")

    archives = {}
    with stage("Source intake", archiveDigests=archives) as notes:
        if website:
            probe(web.IMAGE)
        else:
            probe()
        payloads = []
        for side in ["baseline", "candidate"]:
            payload, digest = ingest(request, side)
            archives[side] = digest
            notes.append(f"{side} SHA-256 {digest}")
            payloads.append(payload)

    # The controller removes the job directory and repeats labelled cleanup
    # after a hard interruption, when Python finally blocks cannot run.
    with tempfile.TemporaryDirectory(dir=job) as directory, ExitStack() as stack:
        root = Path(directory)
        roots = []
        commits = {}
        github = request["scenario"] == "github"
        with stage("Archive extraction", **({"commits": commits} if github else {})) as notes:
            for source, side in zip(payloads, ("baseline", "candidate")):
                subdir = request.get(side + "Root")
                commit, project = extract(
                    source, root / side, github=github,
                    ref=request.get(side + "Ref", ""), subdir=subdir, kind=kind,
                )
                roots.append(project)
                if github:
                    commits[side] = commit
                note = f"{side} {commit or 'ZIP verified'}"
                notes.append(f"{note} /{subdir}" if subdir else note)

        stack.callback(cleanup, job)
        if website:
            with stage("Isolated startup") as notes:
                cid = web.prepare(job, root, roots, request)
                notes.append("Verified resource limits and prepared an offline browser container")
            web.validate(cid)
            return

        with stage("Isolated startup") as notes:
            guard_check(job)
            bearer = None
            if request["manifest"].get("authentication") == "job-bearer":
                bearer = secrets.token_urlsafe(32)
            urls = [stack.enter_context(service(job, dest, bearer)) for dest in roots]
            notes.append("Started two disposable Node runtimes. Readiness checked separately")

        validate(root / "validation.json", request, urls, bearer)


def interrupted(*_):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    raise ImportFailure("Import interrupted")


def main(arguments):
    signal.signal(signal.SIGTERM, interrupted)
    try:
        if arguments == ["--probe"]:
            probe()
        elif arguments == ["--probe-web"]:
            probe(web.IMAGE)
        elif arguments[:1] == ["--cleanup"] and len(arguments) in (1, 2):
            cleanup(None if len(arguments) == 1 else Path(arguments[1]).absolute().parent)
        elif len(arguments) == 1:
            run(Path(arguments[0]).absolute())
        else:
            raise ImportFailure("Expected request file, --probe, --probe-web or --cleanup [request-file]")
    except ImportFailure as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (OSError, KeyError, TypeError, ValueError):
        print("Invalid import request or workspace error", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
