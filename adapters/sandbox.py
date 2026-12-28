"""Local, trusted-team Node profile. No host ports or Docker networks."""

from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import re
import secrets
import socketserver
import subprocess
import threading

from sources import ImportFailure

IMAGE = "node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400"
GUARD = Path(__file__).with_name("guard.mjs").read_text()
DOCKER = ["docker", "--host=unix:///var/run/docker.sock"]
BEARER_NAME = "CHECKIT_TEST_BEARER"
PROXIES = ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "FTP_PROXY", "ALL_PROXY")

# --network none prevents the app from contacting the host, other jobs or
# the public Internet. Docker exec gives each local TCP client one byte stream
# into the namespace. The relay has no destination selected by the application.
BRIDGE = """
const s = require('node:net').connect(3000, '127.0.0.1');
s.on('error', () => process.exit(1));
s.on('close', () => process.exit(0));
s.setTimeout(12000, () => process.exit(1));
process.stdin.pipe(s).pipe(process.stdout);
"""


def client_env():
    # Local socket only. Do not inherit application tokens from the caller.
    keys = ("PATH", "HOME", "DOCKER_CONFIG", "XDG_RUNTIME_DIR", "LANG")
    return {key: os.environ[key] for key in keys if key in os.environ}


def command(*args, timeout=8, bearer=None):
    env = client_env()
    if bearer is not None:
        if args[0] != "create" or not re.fullmatch("[A-Za-z0-9_-]{43}", bearer):
            raise ImportFailure("Invalid test credential binding")
        # The bare variable name asks Docker to copy the value from this
        # subprocess environment. Never include its value in a command line.
        args = ("create", "--env", BEARER_NAME, *args[1:])
        env[BEARER_NAME] = bearer
    try:
        return subprocess.run(
            [*DOCKER, *args], env=env, timeout=timeout, check=True, text=True,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError) as exc:
        raise ImportFailure(f"Local Docker {args[0]} failed or timed out") from exc


def probe(image=IMAGE):
    # Fail closed even if an operator has supplied a remote Docker context.
    fmt = "{{.OSType}} {{.CgroupVersion}} {{.CgroupDriver}} {{.MemoryLimit}} {{.PidsLimit}}"
    response = command("info", "--format", fmt)
    if not re.fullmatch("linux 2 (systemd|cgroupfs) true true", response):
        raise ImportFailure("Docker requires Linux cgroup v2 with CPU, memory and PID limits")
    try:
        command("image", "inspect", "--format", "{{.Id}}", image)
    except ImportFailure as exc:
        raise ImportFailure(f"Missing trusted runtime. Run docker pull {image}") from exc


def labels(job=None):
    def digest(path):
        return hashlib.sha256(os.fsencode(path)).hexdigest()[:24]
    result = ["checkit.project=" + digest(Path.cwd().resolve())]
    if job is not None:
        result.append("checkit.job=" + digest(job.resolve()))
    return result


def cleanup(job=None):
    filters = [arg for label in labels(job) for arg in ("--filter", "label=" + label)]
    ids = command("ps", "--all", "--quiet", "--no-trunc", *filters, timeout=2).split()
    if not ids:
        return
    if not all(re.fullmatch("[0-9a-f]{64}", cid) for cid in ids):
        raise ImportFailure("Unexpected local Docker response")
    command("rm", "--force", *ids, timeout=3)


def options(job):
    args = [
        "--rm", "--pull=never", "--read-only", "--network=none", "--ipc=none",
        "--log-driver=none", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--user=1000:1000", "--pids-limit=48", "--memory=192m", "--memory-swap=192m",
        "--cpus=0.5", "--ulimit=nofile=256:256", "--ulimit=core=0",
        "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m", "--env=PORT=3000",
        "--entrypoint=/bin/busybox",
    ]
    for name in (*PROXIES, *(p.lower() for p in PROXIES)):
        args.extend(["--env", name + "="])
    for label in labels(job):
        args.extend(["--label", label])
    return args


def guard_check(job):
    try:
        command("run", *options(job), IMAGE, "timeout", "-s", "KILL", "10",
                "node", "--input-type=module", "-e", GUARD, "check", timeout=25)
    except ImportFailure as exc:
        raise ImportFailure("Runtime preflight failed. Check Docker's enforced cgroup limits and isolation") from exc


class BridgeHandler(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            subprocess.run(
                [*DOCKER, "exec", "-i", self.server.container, "node", "-e", BRIDGE],
                stdin=self.request, stdout=self.request, stderr=subprocess.DEVNULL,
                env=client_env(), timeout=90, check=False
            )
        except (OSError, subprocess.TimeoutExpired):
            # Closing the stream reports connection failure to the HTTP client.
            self.request.close()


class LocalBridge(socketserver.ThreadingTCPServer):
    daemon_threads = True
    request_queue_size = 4

    def __init__(self, name):
        self.container = name
        self.slots = threading.BoundedSemaphore(4)
        super().__init__(("127.0.0.1", 0), BridgeHandler)

    def process_request(self, request, client_address):
        if self.slots.acquire(blocking=False):
            super().process_request(request, client_address)
        else:
            self.shutdown_request(request)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


@contextmanager
def service(job, root, bearer=None):
    if "," in str(root) or not root.is_absolute():
        raise ImportFailure("Unsupported workspace path")
    name = "checkit-api-" + secrets.token_hex(10)
    # A slow Docker create can outlive a cancelled CLI. Require an explicit
    # second command before a newly created container can execute any code.
    cid = command("create", "--name", name, *options(job),
                  "--mount", f"type=bind,source={root},target=/app,readonly",
                  "--workdir=/app", IMAGE, "timeout", "-s", "KILL", "105",
                  "node", "--input-type=module", "-e", GUARD,
                  "serve-bearer" if bearer is not None else "serve", timeout=30, bearer=bearer)
    if not re.fullmatch("[0-9a-f]{64}", cid):
        raise ImportFailure("Docker did not return a container ID")
    command("start", cid, timeout=15)
    # Containers are removed together by cleanup(job) after both streams close.
    with LocalBridge(name) as bridge:
        thread = threading.Thread(target=bridge.serve_forever, args=(0.1,), daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{bridge.server_address[1]}"
        finally:
            bridge.shutdown()
            thread.join(timeout=1)
