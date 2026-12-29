"""Run the static site pair, Chromium and the trusted runner in one private container."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess

from sandbox import DOCKER, PROXIES, client_env, command, labels
from sources import ImportFailure

# Microsoft Playwright v1.66.1-noble, including the matching browser binaries.
IMAGE = "mcr.microsoft.com/playwright@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199"
MODULES = ("api", "browser", "performance", "plan", "run", "static", "strict-json", "transport")
GUARD = Path(__file__).with_name("web_guard.mjs").read_text()


def stage_runtime(directory, request):
    """Expose just the plan, runner and locked JS dependencies, never the checkout."""
    directory.mkdir()
    (directory / "schemas").mkdir()
    schema = Path("schemas/checkit.schema.json")
    shutil.copyfile(schema, directory / schema)
    modules = directory / "runners"
    modules.mkdir()
    for name in MODULES:
        shutil.copyfile(Path("runners") / (name + ".mjs"), modules / (name + ".mjs"))
    # npm ci leaves command links in .bin. The runtime imports modules directly.
    shutil.copytree("runners/node_modules", modules / "node_modules", symlinks=True,
                    ignore=shutil.ignore_patterns(".bin", ".package-lock.json"))
    plan = {key: request[key] for key in ("kind", "scenario", "id", "project", "manifest")}
    (directory / "plan.json").write_text(json.dumps(plan))
    size = 0
    for root, dirs, files in os.walk(directory):
        for name in dirs + files:
            path = Path(root) / name
            if path.is_symlink() or not (path.is_file() or path.is_dir()):
                raise ImportFailure("Unexpected file in runner dependencies. Reinstall with npm ci")
            size += path.stat().st_size
            if size > 48 * 1024 * 1024:
                raise ImportFailure("Browser runtime exceeds 48 MiB. Reinstall with npm ci")
            path.chmod(0o755 if path.is_dir() else 0o444)
    directory.chmod(0o755)


def options(job):
    args = [
        "--rm", "--pull=never", "--read-only", "--network=none", "--ipc=private",
        "--shm-size=128m", "--log-driver=none", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--user=1000:1000", "--pids-limit=256",
        "--memory=1g", "--memory-swap=1g", "--cpus=2", "--ulimit=nofile=1024:1024",
        "--ulimit=core=0", "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=192m,mode=1777",
        "--entrypoint=/usr/bin/env",
    ]
    for name in (*PROXIES, *(p.lower() for p in PROXIES)):
        args.extend(["--env", name + "="])
    for label in labels(job):
        args.extend(["--label", label])
    return args


def entry(mode):
    return [IMAGE, "-i", "HOME=/tmp", "LANG=C.UTF-8", "PATH=/usr/local/bin:/usr/bin:/bin",
            "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright", "/usr/bin/timeout", "-s", "KILL",
            "100", "node", "--input-type=module", "-e", GUARD, mode, "/runtime/plan.json"]


def prepare(job, root, sites, request):
    runtime = root / "runtime"
    mounts = []
    for source, target in [(sites[0], "/sites/baseline"), (sites[1], "/sites/candidate"),
                           (runtime, "/runtime")]:
        if "," in str(source) or not source.is_absolute():
            raise ImportFailure("Unsupported workspace path")
        mounts.extend(["--mount", f"type=bind,source={source},target={target},readonly"])
    stage_runtime(runtime, request)
    try:
        command("run", *options(job), *entry("check"), timeout=25)
    except ImportFailure as exc:
        raise ImportFailure("Browser preflight failed. Check Docker limits and isolation") from exc
    cid = command("create", *options(job), *mounts, "--workdir=/runtime",
                  *entry("web"), timeout=25)
    if not re.fullmatch("[0-9a-f]{64}", cid):
        raise ImportFailure("Docker did not return a container ID")
    return cid


def validate(cid):
    # Only protocol output reaches the controller's bounded pipe. The container
    # has its own deadline in case the adapter or controller exits abruptly.
    try:
        subprocess.run([*DOCKER, "start", "--attach", cid], env=client_env(),
                       stdin=subprocess.DEVNULL, timeout=110, check=True)
    except subprocess.TimeoutExpired as exc:
        raise ImportFailure("Website comparison timed out") from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ImportFailure("Isolated website comparison failed") from exc
