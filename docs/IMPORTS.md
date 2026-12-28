# Comparing trusted API projects

CheckIT can compare two ZIPs or two refs of a public GitHub repository on a private Linux workstation. Imports are disabled by default. Only enable them for revisions you have reviewed and are authorized to run. Ordinary containers share a kernel with the host. They are unsuitable for hostile code or unreviewed pull requests.

## Project profile

Each version must contain `server.mjs` at the project root. The entry point runs in Node 22 with `PORT=3000` and working directory `/app`. Listen on `127.0.0.1` or `0.0.0.0`. Use built-in modules and relative source files. Package installation, dependency directories, Dockerfiles and custom build commands are unsupported. Prepare any build output yourself before packaging it. Uploaded code cannot specify commands or override the test harness.

Supply an API [manifest](MANIFEST.md) as the request's `manifest` object. Keep it separate from the tested code so both sides are measured against the same expectations. The dashboard and CLI use the same adapter. Imported web pages are disabled until browser execution and network access can be isolated independently.

ZIPs may use a single outer directory. Each ZIP is limited to 5 MiB compressed, 16 MiB expanded, 1,024 entries including implicit directories, 16 path components and 240 characters per path. Use normal files and directories with ASCII letters, digits, spaces or `_.@+()-`. Avoid duplicate names, including case variants, symbolic links, hidden credential files, `.git` and `node_modules`. Include only source needed to run the project. The importer rejects some common sensitive files but cannot identify arbitrary embedded secrets. File permissions from the archive are discarded. Only unencrypted stored and deflated entries are accepted.

GitHub imports request ZIP snapshots directly from `https://codeload.github.com`. Only public repositories are supported. Enter `owner/repository` and two simple ref names such as `main`, `release/2.1`, `v2.1.0`, or full commit IDs. Prefer commit IDs for reproducibility. No Git hooks, submodules, LFS downloads, tokens, private repositories or arbitrary hosts. Redirects are refused. Check the resolved commits in **Archive extraction** and archive SHA-256 digests in **Source intake**. Hashes identify the bytes tested. They do not establish trust.

To test a nested API, set optional `baselineRoot` and `candidateRoot` independently. Omit either field to select that repository root. Both archives undergo full validation and extraction. Only the selected directory, containing its own `server.mjs`, is mounted into each container. Use a relative path up to 120 characters with 1–12 slash-separated segments. Each segment starts with an ASCII letter, digit or underscore. Later characters can also include hyphens or single periods. Empty segments, consecutive periods and symbolic links are rejected.

## Optional API authorization

Add `"authentication": "job-bearer"` to the API test plan when both applications can accept a disposable credential. CheckIT generates a fresh 32-byte random value per comparison. Both containers receive the same URL-safe token in `CHECKIT_TEST_BEARER`. The runner sends it in the HTTP Authorization header using the Bearer scheme on readiness, functional and performance requests. Your application must check the header against this environment variable. See [the protected API fixture](../adapters/tests/protected.mjs) for an example.

Without this setting the adapter supplies no credential. Never enter a production token, set a host credential or add a secret file. The generated value is passed through process environments. It stays out of command arguments, request files and reports. The applications and administrators of the local Docker daemon can read it from the running containers. Use it only for these isolated tests and keep it out of response bodies, application logs and other systems.

## Local requirements

Use Python 3.10+ and a local Linux Docker Engine listening on `/var/run/docker.sock` with cgroup v2 and enforced CPU, memory, swap and process limits. Remote contexts and Docker Desktop path remapping are unsupported. Run the following in the checkout root after building CheckIT and installing the runner dependencies.

```sh
docker pull node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
python3 adapters/run.py --probe
python3 -m unittest discover -s adapters/tests -v
python3 adapters/tests/docker_smoke.py
# Verify anonymous HTTP 401 and authenticated HTTP 200 on the private API fixture
python3 adapters/tests/docker_smoke.py --auth
# Optional public GitHub test using the reviewed snapshots below
python3 adapters/tests/docker_smoke.py --github
```

The probe checks reported engine capabilities and image availability. At execution, the adapter verifies actual cgroup limits with a trusted preflight and repeats those checks inside each container before loading any project code. Docker may ignore limit flags in rootless mode without delegated cgroup controllers. A failed check blocks execution. Use a machine with enforceable limits. There is no host execution fallback.

The smoke test packages the two checked-in APIs, starts a private comparison and requires a genuine regression with successful import stages. It needs functioning Docker limits. The unit tests are independent of Docker.

## CLI

This example packages the sample APIs and uses their test plan. Run it from the repository root.

```sh
mkdir -p .checkit/demo
python3 - <<'PY'
from pathlib import Path
import json, zipfile

demo = Path(".checkit/demo").resolve()
request = {"kind": "api", "project": "Inventory", "scenario": "zip",
           "manifest": json.loads(Path("examples/api-baseline/checkit.json").read_text())}
for side in ["baseline", "candidate"]:
    archive = demo / (side + ".zip")
    with zipfile.ZipFile(archive, "w") as dest:
        dest.write(Path("examples/api-" + side) / "server.mjs", "server.mjs")
    request[side + "Path"] = str(archive)
(demo / "request.json").write_text(json.dumps(request))
PY
./build/checkit compare --request .checkit/demo/request.json --trusted-imports
```

A detected regression exits with status 1. For a GitHub comparison keep `kind`, `project` and `manifest`. Replace the two path fields and scenario with these fields, using these pinned sample snapshots or substituting your own reviewed sources.

```json
{
  "scenario": "github",
  "repository": "Harsh02709/CheckIT",
  "baselineRef": "3cd3c5eca0061cbdf4fce64765622af35bb5f6f1",
  "candidateRef": "6e6d9d37d4d4638bc8c79355a5181ec63434384a",
  "baselineRoot": "examples/api-baseline",
  "candidateRoot": "examples/api-candidate"
}
```

## Execution boundaries and recovery

Each API receives its own non-root disposable container, a read-only source mount, half a CPU, 192 MiB RAM, no swap, up to 48 processes or threads and a 16 MiB temporary filesystem. The root filesystem is read-only. Linux capabilities are dropped. Docker logging and container networking are disabled. No Docker socket, cloud credentials, repository token or proxy credentials are mounted in the application. Keep the workstation private. Local users can reach the short-lived loopback endpoints during a run.

A bounded relay opens TCP streams through Docker exec to port 3000 in each container. Opening new connections incurs overhead, so this mode is for comparative checks under an equivalent workload, not absolute throughput claims. The validation subprocess has an 80-second deadline and the container command has a 105-second deadline. On normal exit or cancellation the adapter removes both containers and temporary source directories. For an interrupted controller, stop all comparisons from this checkout before using `python3 adapters/run.py --cleanup`. It targets containers labelled for this checkout root. Moving the checkout first changes that label.
