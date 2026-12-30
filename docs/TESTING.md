# Verification

Run from a clean Linux checkout with a supported toolchain. Use Node 24 for development. Testing the optional TypeScript transform requires Node 22.13 or newer. The build and tests must finish without errors.

```sh
bash scripts/build.sh
bash scripts/test.sh
```

The scripts use separate build trees for the live application and static site. The browser smoke tests open temporary loopback servers on ports 3011, 3012 and 3013. Close any other services on those ports first. Tests use temporary metadata directories, never the default local history.

| Suite | Behavior checked |
| --- | --- |
| CTest core | Invalid requests, ambiguous JSON, interrupted Build records, missing evidence, required stages, insufficient metrics, worker death, deadline and cancellation, process environment, persistence, locking and retention |
| CTest integration | Actual HTTP requests, invalid manifests, API and browser controls and regressions, incomplete sample count, origin policy, exclusive port binding, queue overflow, cancellation, failed SQLite writes, failed cleanup, forced shutdown and recovery |
| Node runner | Manifest constraints, GET timeout and response size, no redirects, duplicate fields and lossy numbers in raw responses, typed contracts, OpenAPI subset, delayed text updates, sample distributions, pixel changes, missing PNG and unavailable Chromium |
| Python adapter | Corrupt and oversized input, unsafe archive entries, invalid or unavailable GitHub sources, preflight failure, resource controls, labelled cleanup and invalid plans |
| React | Lint, report escaping, filters, project profiles, changes in nested fields |
| Browser smoke | Local project save and launch, delayed health responses, disabled browser storage, responsive static evidence, on-demand video playback and transcript navigation, field values and types, assertion links, keyboard latency inspection, historical comparisons, HTML and JSON downloads, downloaded difference PNGs for both control and regression viewports, absence of API traffic and upload forms in the public viewer |

The recovery tests reopen a database containing an unfinished Build stage and separately kill a controller during Performance. They verify that partial evidence survives without authorizing release. The tests for unwritable directories require an unprivileged account. The trusted Docker website test exercises successful and malformed TypeScript builds. It also checks a hard interruption between the two TypeScript transforms. A temporary copy of the runner pauses after the real baseline transform, with the same guard and limits as a normal build. The test verifies the saved stage and container, kills the controller, then restarts it. The previous job and its Build stage must both end in ERROR, the new control must pass and all job files and labelled containers must be gone. This check requires the compatible Linux host used by the trusted main workflow. Pull request builds skip Docker checks.

The ordinary suite checks that uploads are disabled by default. On trusted main builds the workflow also runs `node runners/import-smoke.mjs api` and `node runners/import-smoke.mjs web` after the corresponding isolated CLI checks. These tests select paired ZIPs in Chromium, revisit the source step, verify that consent resets, upload the original files and check the expected regression. They compare both archive digests against the displayed values and the downloaded report.

Run `python3 adapters/tests/docker_smoke.py` on a compatible Docker host with the pinned runtime image. For static sites, pull the pinned browser image and run `python3 adapters/tests/website_smoke.py`. These checks exercise real extraction, application startup and comparison. Execution fails closed when resource controls are unavailable. See [imports](IMPORTS.md).

## Native Windows tests

The Windows runner builds with MSVC and runs the C++ unit tests and HTTP integration suite. Two POSIX directory-permission checks run on Linux only. The Windows [package test](../scripts/test_windows_package.py) checks the checksum and revision, extracts to a path with spaces and non-ASCII characters and removes the development Node installation from PATH for the application tests. It runs the supplied Chromium installation command, checks both disabled import flags, the API control, website regression, browser traces, saved history and the packaged dashboard. On GitHub Actions it also starts the executable without arguments and checks the dashboard on its default port. The visual appearance of the Windows default browser still requires a manual check. See the [build guide](WINDOWS.md#build-from-source) to repeat this locally. WSL 2 is a separate configuration.

## Release coverage

The end-to-end examples cover paired HTTP handlers, a TypeScript rental calculator with per-viewport execution coverage, two screen sizes, real screenshots and traces, failed assertions, advisory changes, axe findings, measured latency and error counts. The [recorded results](../reports/runs.json) include one passing control and one failing regression per application type.

Windows x64 and Linux support the bundled examples. Only Linux can run Docker imports. Local/private execution of additional projects is limited to reviewed, dependency-free Node APIs and static sites with prebuilt assets or a single TypeScript entry point. Arbitrary builds, hosted execution, server-rendered website imports, private GitHub authentication, external identity providers and persistent API credentials, arbitrary OpenAPI documents, image sources, remote execution and multi-user access are outside the verified scope. Every new execution profile needs its own positive control and regression test.

## Refresh public evidence

Use a reviewed checkout with only public sample data. The recording script creates a new, temporary state directory. It checks return codes, decisions and required findings before replacing the report archive. Capture the screenshot from that same archive, inspect it and run the static browser test.

```sh
python3 scripts/record.py
npm --prefix apps/web run pages -- --capture
node runners/ui-smoke.mjs --capture
npm --prefix apps/web run pages
node runners/ui-smoke.mjs
```

Generated evidence contains actual timing, so two recordings need not be byte-identical. Inspect traces and screenshots before committing. Never publish a private run archive.
