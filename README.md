# CheckIT — by Harsh Khatri

Compare a working release with a proposed change. CheckIT runs both versions against one test plan and shows the evidence behind a release decision.

[**Download CheckIT for Linux x86-64**](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz) · [Checksum](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz.sha256) · [Installation](docs/DOWNLOAD.md) · [Source ZIP](https://github.com/Harsh02709/CheckIT/archive/refs/heads/main.zip) · [View live demo](https://harsh02709.github.io/CheckIT/) · [Recorded comparisons](reports/runs.json) · [Build status](https://github.com/Harsh02709/CheckIT/actions)

Open the live demo and choose **Watch walkthrough** for a captioned tour of the local app. The demo lets you explore recorded comparisons without installing anything.

![CheckIT dashboard showing four recorded release comparisons](reports/dashboard.png)

## Run locally

For the prebuilt app, download the package and checksum above. Follow the [startup instructions](docs/DOWNLOAD.md) to verify the archive, extract it and run `./checkit`. Node.js is required. Website tests also need Chromium.

To build from source, extract the source ZIP and open its root directory, or clone the repository.

```sh
git clone https://github.com/Harsh02709/CheckIT.git
cd CheckIT
```

Use Linux with a current C++20 compiler (GCC 13+), glibc 2.34+, Make, CMake 3.22+, Python 3.10+, Node.js 22.12+ and npm. Use Node 24 for development and the full test suite. The build downloads pinned native dependencies, installs both npm lockfiles, and uses system Chromium or installs Playwright Chromium. On a minimal Linux system, install Chromium's OS dependencies as described in [deployment](docs/DEPLOYMENT.md).

```sh
bash scripts/build.sh
./build/checkit serve
```

Open **http://127.0.0.1:3000**. Choose **New comparison**, select **HTTP API** or **Website**, and start with a **Control example**. Review the summary and launch validation. To customize the checks or load a manifest, choose **Edit test details**. Repeat with **Regression example**. Select a finding in **Release readiness** to open the exact check. Expand **Expected** to inspect its assertions. **Technical details** reveals the execution log on the overview and raw responses in the API diff. Use **Performance** to inspect individual requests and **Compare runs** to see which outcomes changed for matching plans. For imported sources, open **Source versions** to check the digests and resolved GitHub commits. Use **Report** to download self-contained HTML or JSON. Saved project plans stay in this browser. Completed runs and evidence live in the controller's SQLite database.

| Example | Control | Regression |
| --- | --- | --- |
| Atlas inventory API | Same handler on two ports | Item ID changes type, stock changes and the unknown-item error changes |
| Railway booking website | Same page on two ports | Reservation text changes and contrast drops. Review the desktop and mobile screenshots |

In a website run, choose **Screenshots** and switch between the original pair, the draggable overlay and **Difference**. The highlighted PNG is generated locally from the recorded screenshots. CheckIT only displays it if the pixel count matches the original measurement.

**Use only trusted, reviewed projects.** The default mode runs bundled fixtures. For your own project, see [ZIP and GitHub imports](docs/IMPORTS.md). The two opt-in Docker profiles support dependency-free Node APIs with `server.mjs` and static sites with `index.html`. For a single TypeScript module, see the [offline build guide](docs/IMPORTS.md#optional-typescript-build) and [kayak rental example](examples/typed-site). Both require enforceable resource limits. Never put credentials or personal data in manifests or responses. The [security model](docs/SECURITY.md) covers execution and storage.

## Command line

Stop the server before using the same state directory, or supply a different private directory with `--state`. Run commands from the project root.

```sh
./build/checkit compare api control > control.json
./build/checkit compare api regression > regression.json
./build/checkit compare web control > website.json
./build/checkit compare web regression > booking.json
```

The two regression commands intentionally exit 1. Each accepted comparison emits a JSON report on stdout and structured stage events on stderr. A rejected request emits an error on stderr. To customize a run use `./build/checkit compare --request request.json`. Start from this minimal request, then add a [manifest](docs/MANIFEST.md) object to override the built-in plan.

```json
{"project":"Store","kind":"api","scenario":"regression"}
```

| Decision | Exit | Meaning |
| --- | --- | --- |
| PASS | 0 | Required evidence is present and all required checks passed |
| FAIL | 1 | A blocking regression or budget violation was detected |
| ERROR | 2 | Execution or setup failed, or evidence was missing |
| INCONCLUSIVE | 3 | Comparison lacked sufficient observations or a reliable baseline |

Cancellation is recorded separately. A visual change alone is advisory. Even a PASS applies only to the supplied plan.

## Development

```sh
bash scripts/test.sh
```

The test script checks the C++ controller, runner, import policy, frontend, live dashboard and read-only site. The dashboard lets you add GET checks, edit JSON and field assertions, and configure browser actions and viewport sizes. The release report links stages to their evidence and lists missing checks after an interruption. Run the [Docker smoke test](docs/IMPORTS.md) separately on a compatible host. The public build is a static viewer of four recorded comparisons. It cannot launch jobs or accept uploads.

- [Architecture and design decisions](docs/ARCHITECTURE.md)
- [Test plans and limits](docs/MANIFEST.md) · [JSON schema](schemas/checkit.schema.json)
- [Local HTTP and worker protocol](docs/PROTOCOL.md)
- [Testing and release coverage](docs/TESTING.md)
- [Private deployment and GitHub Pages](docs/DEPLOYMENT.md)
