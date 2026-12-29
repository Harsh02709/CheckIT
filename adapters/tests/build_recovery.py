"""Trusted Linux integration check. Only the disposable runner pauses mid-build."""

from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sandbox import cleanup, command, labels


def prepare(root):
    # Nothing in the installed runner, app or isolation guard accepts test hooks.
    root.mkdir()
    for name in ("adapters", "examples", "schemas"):
        (root / name).symlink_to(Path(name).resolve(), target_is_directory=True)
    runners = root / "runners"
    runners.mkdir()
    (runners / "node_modules").symlink_to(Path("runners/node_modules").resolve(), target_is_directory=True)
    for module in Path("runners").glob("*.mjs"):
        shutil.copyfile(module, runners / module.name)
    script = runners / "run.mjs"
    source = script.read_text()
    anchor = "outputDigests[side] = await inputs.sources[i].buildTypeScript();"
    if source.count(anchor) != 1:
        raise RuntimeError("Check the synchronization point in the TypeScript build")
    script.write_text(source.replace(anchor, anchor + """
          if (i === 0) {
            const {writeFile} = await import('node:fs/promises');
            await writeFile('/tmp/first-build', outputDigests[side]);
            await new Promise(resolve => setTimeout(resolve, 45000));
          }"""))


def first_run():
    with closing(sqlite3.connect("file:state/runs.sqlite?mode=ro", uri=True)) as db:
        row = db.execute("SELECT body FROM runs WHERE id=1").fetchone()
        return json.loads(row[0]) if row else {}


def containers(job):
    filters = [arg for label in labels(job) for arg in ("--filter", "label=" + label)]
    return command("ps", "--all", "--quiet", "--no-trunc", *filters).split()


def interrupt_build(process, job):
    deadline = time.monotonic() + 75
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Comparison exited before the build could be interrupted")
        # Source staging starts after the SQLite transaction creating the run.
        if (job / "import").exists():
            saved = first_run()
            stage = (saved.get("stages") or [{}])[-1]
            if (saved.get("status"), stage.get("name"), stage.get("status")) == ("RUNNING", "Build", "RUNNING"):
                ids = containers(job)
                if len(ids) != 1 or not re.fullmatch("[0-9a-f]{64}", ids[0]):
                    raise RuntimeError("Expected one isolated build container")
                digest = command("exec", ids[0], "sh", "-c", "if test -f /tmp/first-build; then cat /tmp/first-build; fi")
                if re.fullmatch("[0-9a-f]{64}", digest):
                    process.kill()
                    process.wait(timeout=5)
                    if command("inspect", "--format", "{{.State.Running}}", ids[0]) != "true":
                        raise RuntimeError("Expected a running container for the controller to reclaim")
                    return
        time.sleep(0.2)
    raise RuntimeError("No committed Build stage with a completed baseline transform")


def check_recovery(root, archive, plan):
    project = Path.cwd()
    binary = project / "build/checkit"
    prepare(root)
    request = {"project": "Interrupted transform", "scenario": "zip", "kind": "web",
               "manifest": plan, "baselinePath": str(archive), "candidatePath": str(archive)}
    (root / "request.json").write_text(json.dumps(request))
    job = root / "state/jobs/1"
    # Both the project and job labels are tied to absolute paths.
    os.chdir(root)
    try:
        with subprocess.Popen([binary, "compare", "--state", "state", "--trusted-web-imports",
                               "--request", "request.json"], stdout=subprocess.DEVNULL) as process:
            try:
                interrupt_build(process, job)
            finally:
                if process.poll() is None:
                    process.kill()
        if not (job / "import").is_file():
            raise RuntimeError("No durable import to recover")
        subprocess.run([binary, "compare", "api", "control", "--state", "state"],
                       check=True, timeout=45, stdout=subprocess.DEVNULL)
        saved = first_run()
        last = saved["stages"][-1]
        if (saved["status"], last["name"], last["status"]) != ("ERROR", "Build", "ERROR") or saved["checks"]:
            raise RuntimeError("Interrupted build must end in ERROR without a release decision")
        if any(job.parent.iterdir()) or containers(job):
            raise RuntimeError("Restart left job files or an isolated container behind")
        print("Recovered interrupted TypeScript build, removed container and passed next control")
    finally:
        try:
            cleanup(job)
        finally:
            os.chdir(project)
