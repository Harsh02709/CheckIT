# Comparing trusted projects

CheckIT can compare two ZIPs or two refs of a public GitHub repository on a private Linux workstation. Imports are disabled by default. Only enable them for revisions you have reviewed and are authorized to run. Ordinary containers share a kernel with the host. They are unsuitable for hostile code or unreviewed pull requests.

For Windows, see the [WSL 2 setup and native app limits](WINDOWS.md#test-your-own-projects-from-windows).

## API profile

Each version must contain `server.mjs` at the project root. The entry point runs in Node 22 with `PORT=3000` and working directory `/app`. Listen on `127.0.0.1` or `0.0.0.0`. Use built-in modules and relative source files. Package installation, dependency directories, Dockerfiles and custom build commands are unsupported. Prepare any build output yourself before packaging it. Uploaded code cannot specify commands or override the test harness.

Supply an API [manifest](MANIFEST.md) as the request's `manifest` object. Keep it separate from the tested code so both sides are measured against the same expectations. The dashboard and CLI use the same adapter. Enable this profile with `--trusted-imports`.

## Static website profile

Enable this profile separately with `--trusted-web-imports`. Package each site with a root `index.html` and its local assets. Both sites use the same [website manifest](../examples/web-baseline/checkit.json). CheckIT serves exact file paths and directory indexes on two loopback ports inside the disposable browser container. It serves prebuilt assets by default. The optional TypeScript profile below runs a fixed transform. Neither profile executes project build scripts, installs packages from the inputs or starts a server supplied by the site.

Supported assets include HTML, CSS, JavaScript modules, JSON, common web images, fonts, text and web manifests. See the [extension list](../runners/static.mjs). Hidden files are ignored. The server supports GET and HEAD without a single-page app fallback. Use local assets only. External resources, frames, service workers and WebSockets are blocked. Keep readiness and performance responses under 32 KiB. Inline PNGs and repacked trace ZIPs are limited to 400 kB each. Exceeding a limit is an execution error.

Use a Linux Docker host with the limits below. Install the pinned Playwright 1.66.1 runtime and run these checks from the source checkout after building. The smoke test submits a control pair and a regression pair from ZIP files, then compares the two reviewed GitHub versions of the booking page. For a local dashboard, use the last command. Both import flags can be specified together.

```sh
docker pull mcr.microsoft.com/playwright@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
python3 adapters/run.py --probe-web
python3 adapters/tests/website_smoke.py
./build/checkit serve --trusted-web-imports
```

For the CLI, change the ZIP example below to use `"kind": "web"`, `examples/web-baseline/checkit.json` and `examples/web-{side}/index.html` stored as `index.html`. Use `--trusted-web-imports` on the comparison command. For the GitHub example select `examples/web-baseline` and `examples/web-candidate`.

### Optional TypeScript build

Choose **Build app.ts as a browser module** in the website form or set `"build": "typescript"` in the [manifest](MANIFEST.md). Supply a root `app.ts` (up to 128 KiB, UTF-8) alongside `index.html`. The page must load the output, for example with `<script type="module" src="/app.js"></script>`. Leave `app.js` out of both archives. An existing output is a configuration error.

After isolation checks, the fixed Node transform runs inside the offline browser container. It produces a separate in-memory `/app.js` for each version, limited to 256 KiB. The Build stage records both output digests. A transform error stops the job before Chromium starts. Each journey must load `/app.js` from the assigned origin and execute it. CheckIT compares the SHA-256 digest of the script in Chromium's JavaScript coverage with that side's build output. Preloading alone cannot pass this check. Query strings and URL fragments are supported. Omit custom `//# sourceURL` debug aliases because they can change the script identity in Chromium coverage. Use visible text assertions to verify the script's behavior.

The pinned browser image uses Node 26. CheckIT uses its `stripTypeScriptTypes` API in strip mode. Use erasable syntax such as type annotations and interfaces in one browser module per side. Precompile features that require generating JavaScript, such as enums and parameter properties. It does not type-check, bundle imports, process JSX, load a project configuration or run a package manager. Use prebuilt assets for projects that need those features.

Try the [Tideway rental example](../examples/typed-site). From the checkout root, create a ZIP containing only the two website inputs.

```sh
mkdir -p .checkit/demo
python3 -m zipfile -c .checkit/demo/tideway.zip examples/typed-site/index.html examples/typed-site/app.ts
./build/checkit serve --trusted-web-imports
```

Choose **Website** and **ZIP archives**, supply this ZIP twice for a control, choose **Configure tests** → **Edit test details**, then load [checkit.json](../examples/typed-site/checkit.json). The journey verifies the initial price, adds a second kayak and checks that the total changes from $24 to $48.

## Archive and repository limits

ZIPs may use a single outer directory. Each ZIP is limited to 5 MiB compressed, 16 MiB expanded, 1,024 entries including implicit directories, 16 path components and 240 characters per path. Use normal files and directories with ASCII letters, digits, spaces or `_.@+()-`. Avoid duplicate names, including case variants, symbolic links, hidden credential files, `.git` and `node_modules`. Include only source needed to run the project. The importer rejects some common sensitive files but cannot identify arbitrary embedded secrets. File permissions from the archive are discarded. Only unencrypted stored and deflated entries are accepted.

GitHub imports request ZIP snapshots directly from `https://codeload.github.com`. Only public repositories are supported. Enter `owner/repository` and two simple ref names such as `main`, `release/2.1`, `v2.1.0`, or full commit IDs. Prefer commit IDs for reproducibility. No Git hooks, submodules, LFS downloads, tokens, private repositories or arbitrary hosts. Redirects are refused. Check the resolved commits in **Archive extraction** and archive SHA-256 digests in **Source intake**. Hashes identify the bytes tested. They do not establish trust.

To test a nested project, set optional `baselineRoot` and `candidateRoot` independently. Omit either field to select that repository root. Both archives undergo full validation and extraction. Only the selected directory, containing its own `server.mjs` or `index.html`, is mounted into each container. Use a relative path up to 120 characters with 1–12 slash-separated segments. Each segment starts with an ASCII letter, digit or underscore. Later characters can also include hyphens or single periods. Empty segments, consecutive periods and symbolic links are rejected.

## Optional API authorization

Add `"authentication": "job-bearer"` to the API test plan when both applications can accept a disposable credential. CheckIT generates a fresh 32-byte random value per comparison. Both containers receive the same URL-safe token in `CHECKIT_TEST_BEARER`. The runner sends it in the HTTP Authorization header using the Bearer scheme on readiness, functional and performance requests. Your application must check the header against this environment variable. See [the protected API fixture](../adapters/tests/protected.mjs) for an example.

Without this setting the adapter supplies no credential. Never enter a production token, set a host credential or add a secret file. The generated value is passed through process environments. It stays out of command arguments, request files and reports. The applications and administrators of the local Docker daemon can read it from the running containers. Use it only for these isolated tests and keep it out of response bodies, application logs and other systems.

## Local requirements and API setup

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

The website profile uses one network-disabled, read-only container with up to two CPUs, 1 GiB RAM, no swap, 256 processes or threads, 128 MiB shared memory and a 192 MiB temporary filesystem. It runs as UID 1000 with no capabilities and a 100-second in-container deadline. Only the selected site directories and a staged copy of the runner, its dependencies, schema and test plan are mounted read-only. No host ports are opened. Chromium uses separate contexts for the sites. Both versions share a kernel and the same container. Use only trusted sites with synthetic data.

Each API receives its own non-root disposable container, a read-only source mount, half a CPU, 192 MiB RAM, no swap, up to 48 processes or threads and a 16 MiB temporary filesystem. The root filesystem is read-only. Linux capabilities are dropped. Docker logging and container networking are disabled. No Docker socket, cloud credentials, repository token or proxy credentials are mounted in the application. Keep the workstation private. Local users can reach the short-lived loopback endpoints during a run.

A bounded relay opens TCP streams through Docker exec to port 3000 in each container. Opening new connections incurs overhead, so this mode is for comparative checks under an equivalent workload, not absolute throughput claims. The validation subprocess has an 80-second deadline and the container command has a 105-second deadline. On normal exit or cancellation the adapter removes both containers and temporary source directories. For an interrupted controller, stop all comparisons from this checkout before using `python3 adapters/run.py --cleanup`. It targets containers labelled for this checkout root. Moving the checkout first changes that label.
