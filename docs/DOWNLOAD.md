# CheckIT for Linux x86-64

The prebuilt package contains the C++ controller, dashboard, validation runners, import adapter and sample projects. Use a private Linux workstation compatible with Ubuntu 24.04 x86-64, including its glibc and libstdc++ runtimes. Install Node.js 22.12 or newer on your PATH. Node 24 is recommended.

## Download and start

Download the [Linux application](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz) and its [SHA-256 checksum](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz.sha256) to an empty, private directory. Verify the checksum before extracting.

```sh
sha256sum -c CheckIT-linux-x86_64.tar.gz.sha256
tar -xzf CheckIT-linux-x86_64.tar.gz
cd CheckIT
./checkit
```

Open **http://127.0.0.1:3000**. Choose **New comparison** and try the HTTP API control followed by the regression example. Press Ctrl+C to stop the server. Run `./checkit serve --port 3001` to use another port. Keep the service private and on loopback.

The checksum detects transfer errors. Always obtain both files from a trusted workflow. The extracted `REVISION` contains the source commit. For a specific revision, sign in to GitHub and download **CheckIT-linux-x86_64** from a successful [CheckIT workflow](https://github.com/Harsh02709/CheckIT/actions/workflows/checkit.yml) on main. Unzip the artifact to get the same two files. If that artifact has expired, follow the [source installation guide](https://github.com/Harsh02709/CheckIT#run-locally).

## Browser checks

Chromium is a separate dependency. CheckIT supports a native Chromium installation at `/usr/bin/chromium`. For other machines, including Ubuntu hosts with a Snap launcher, install the matching Playwright Chromium from inside the extracted folder.

```sh
node runners/node_modules/playwright/cli.js install --with-deps chromium
```

The system dependency step may require administrator permissions. Run CheckIT as an ordinary user. Verify both types from the same directory with the server stopped.

```sh
./checkit compare api control > control.json
./checkit compare web regression > regression.json
```

The control should exit 0 with PASS. The regression should exit 1 with FAIL and contain a browser assertion and screenshot differences. ERROR exits 2 and INCONCLUSIVE exits 3. Reports may contain sensitive evidence. Store them privately.

## State and imports

Keep the extracted folder together. Relative paths, including `--request` and `--state`, resolve from this folder. State defaults to `.checkit`. To keep history across upgrades, use a separate absolute path such as `./checkit serve --state "$HOME/.local/state/checkit"`. Stop the old controller, resolve any interrupted imports and back up state before switching versions.

Trusted imports are disabled by default. They also require Python 3.10+, a compatible local Docker Engine, enforceable limits and the pinned runtime. Review the [execution boundary](https://github.com/Harsh02709/CheckIT/blob/main/docs/SECURITY.md) and [import instructions](https://github.com/Harsh02709/CheckIT/blob/main/docs/IMPORTS.md) before using them. The Docker integration test fixtures are in the source repository.

## Build the package

From a clean Git checkout on Linux x86-64, install the [source prerequisites](https://github.com/Harsh02709/CheckIT#run-locally), GNU tar, gzip and binutils. Use the following commands.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
bash scripts/build.sh
bash scripts/package-linux.sh
python3 scripts/test_package.py
```

The archive and checksum are written to `build/`. The package test extracts a fresh copy, runs API and browser comparisons, starts the server and checks the bundled UI and history. For distribution use only a reviewed commit with a clean build directory.
