# Deployment

## Private Windows workstation

See the [portable Windows package and build guide](WINDOWS.md). The Windows application serves the local UI on loopback, keeps its database in `%LOCALAPPDATA%\CheckIT` and supports the bundled comparisons. It never executes uploaded projects. Use the Linux controller for Docker imports.

## Private Linux workstation

Use the tools in the [README](../README.md). From the repository root, run `bash scripts/build.sh`. On Ubuntu, the following command installs the supported Playwright browser and its system dependencies after the runner package is installed. The system package step may require administrator permissions.

```sh
runners/node_modules/.bin/playwright install --with-deps chromium
bash scripts/test.sh
./build/checkit serve --port 3000
```

Open the controller on IPv4 loopback. The same listener serves the production React bundle and API. A healthy instance answers `GET /api/health` with `ok` true. Check `imports` for APIs and `webImports` for websites separately. The status endpoint cannot certify a particular input or browser run. Launch a control comparison for an end-to-end check.

Leave the server in default mode unless you need [trusted imports](IMPORTS.md). For imports, pull the documented runtime, verify the Docker smoke test, stop the controller and restart with `./build/checkit serve --trusted-imports` for APIs or `./build/checkit serve --trusted-web-imports` for static sites. Keep the controller on the host. Giving a web container the host Docker socket would extend the trust boundary.

Use a dedicated private directory for state. The default is `.checkit`. Close the controller before moving or backing up the directory. Preserve it across restarts. Inspect failed cleanup diagnostics before removing anything. Restart in the same checkout and state directory to recover interrupted jobs as ERROR and reclaim temporary files.

For prebuilt binaries see [Linux package](DOWNLOAD.md).

## Public static site

[The GitHub Pages demo](https://harsh02709.github.io/CheckIT/) opens a landing page with a real workspace screenshot. Choose **View live demo** to explore saved reports. **Watch walkthrough** on the landing page and **Watch tour** inside the demo play the same captioned recording. The static build copies both video formats from `reports/` and bundles the timestamped transcript from `reports/tour.json`. The browser requests the recording only after a click. Static builds load relative assets and hash routes under `/CheckIT/`. The trusted main workflow assembles the site only after both platforms pass. It checks the Windows and Linux downloads and their SHA-256 files under `downloads/` before uploading the Pages artifact. The site serves both packages as files. No backend runs on Pages. Uploaded projects and local databases are never published.

```sh
npm ci --prefix runners
npm ci --prefix apps/web
npm --prefix apps/web run pages
python3 -m http.server 3012 --bind 127.0.0.1 --directory build/pages
```

Visit the `/CheckIT/` path on the temporary server. The public directory is `build/pages/CheckIT`. A normal frontend build writes to `apps/web/dist` and connects to the controller.

In GitHub repository settings, select **Pages → Source → GitHub Actions**. The [workflow](../.github/workflows/checkit.yml) checks the build and tests on pull requests. A push or manual run on main also tests trusted Docker imports, launches an extracted Linux package and makes the static artifact eligible for deployment. Only the deployment job receives Pages write and OIDC permissions. It deploys the existing static artifact using the official GitHub Pages action. Verify the deployment step ran, open the site and check an example report. A successful build alone does not confirm publication.
