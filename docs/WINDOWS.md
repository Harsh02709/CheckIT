# CheckIT on Windows

## Start the portable app

Use Windows 11 on an Intel or AMD x64 computer. The automated Windows tests run on Windows Server 2022. The native app runs the dashboard, saved plans, built-in API and website comparisons, evidence viewer, history and exports. You can edit the example tests and run them again. The native edition does not execute uploaded projects.

1. Download the [Windows ZIP](https://harsh02709.github.io/CheckIT/downloads/CheckIT-windows-x86_64.zip) and the [checksum file](https://harsh02709.github.io/CheckIT/downloads/CheckIT-windows-x86_64.zip.sha256). Use the official download and verify it before opening the app.
2. Choose **Extract All** and select a short, private path such as a folder in your user profile. Keep the whole extracted folder together. Node.js 24 is included.
3. Open **CheckIT** and double-click **checkit.exe**. Keep the console window open. If your browser doesn't open, visit [the dashboard](http://127.0.0.1:3000/).
4. Choose **New comparison → HTTP API → Control example → Configure tests → Launch validation**. The control uses the same working version twice. Try **Regression example** to see the changed inventory values.
5. For website tests, double-click **Install browser.cmd** once while online. This downloads the Playwright version of Chromium for your Windows account. Run a website comparison after setup finishes.

Press **Ctrl+C** in the console to stop the server. If a job is interrupted, the next start records it as ERROR. You can then launch a fresh comparison. The executable is unsigned. Respect your Windows security settings and your organization's software policy.

### Verify the download

In the folder containing both downloads, run these commands in PowerShell.

```powershell
$file = 'CheckIT-windows-x86_64.zip'
$expected = ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $expected) {
    throw 'Checksum mismatch. Discard the archive.'
}
```

A matching checksum detects a damaged or mismatched download. The `REVISION` file contains the Git commit used to build it.

### Local data and commands

Reports and history live in `%LOCALAPPDATA%\CheckIT`. Saved plans stay in the browser you used. Extract new versions into a new folder and stop the old app before starting the new one. Keep private reports out of cloud-synced or shared directories.

Run commands from PowerShell inside the extracted CheckIT directory. Stop the dashboard before running the CLI against the same history. The example regression intentionally exits with code 1.

```powershell
.\checkit.exe compare api control
.\checkit.exe compare web regression
.\checkit.exe serve --port 3001
```

With an explicit `serve` command, open the URL manually, for example [port 3001](http://127.0.0.1:3001/). Use `--state` with a private folder to keep a separate history. With `--request` and `--state`, relative paths resolve from your shell's current directory.

## Test your own projects from Windows

ZIP and GitHub imports require the **Linux** app and a compatible local Docker Engine. Windows can host this separate Linux environment through WSL 2. The Windows CI tests cover the native executable. The WSL steps below depend on your distribution and Docker configuration and are not part of those tests.

1. Follow [Microsoft's WSL installation guide](https://learn.microsoft.com/windows/wsl/install) to set up Ubuntu 24.04 under WSL 2. In PowerShell, `wsl --list --verbose` should show version 2.
2. Inside Ubuntu install Linux Node.js 24, Python 3.10 or newer and a [local Linux Docker Engine](https://docs.docker.com/engine/install/ubuntu/) for that distribution. Use a dedicated private machine. Docker access is powerful. Remote contexts and Docker Desktop path remapping are unsupported.
3. Use a directory under your Linux home, away from Windows mounts such as `/mnt/c`. Download, verify and extract the [Linux package](DOWNLOAD.md) there. Stop the native Windows dashboard before starting another server on the same port.
4. Choose the appropriate profile in the [import guide](IMPORTS.md). Pull its exact pinned image, then run the matching probe from the extracted Linux directory. Enable only the profiles you need.

For API imports, after pulling the API image, use the following in Ubuntu.

```sh
python3 adapters/run.py --probe && ./checkit serve --trusted-imports
```

For website imports, after pulling the browser image, use the following.

```sh
python3 adapters/run.py --probe-web && ./checkit serve --trusted-web-imports
```

Open the loopback address in the Windows browser and check **Settings**. If the WSL host cannot enforce the isolation limits, use a compatible private Linux machine. Keep the controller bound to loopback. Never bypass an isolation failure or run unreviewed inputs.

## Build from source

Install Visual Studio 2022 with **Desktop development with C++** and a current Windows SDK, CMake 3.22+, Git, Node.js 24 x64, Python 3.10+ and PowerShell 7. Run from the root of a clean checkout in PowerShell.

```powershell
npm.cmd ci --prefix runners
npm.cmd ci --prefix apps/web
npm.cmd --prefix apps/web run build
node runners/node_modules/playwright/cli.js install chromium
cmake -S . -B build -A x64
cmake --build build --config Release --parallel 2
ctest --test-dir build -C Release --output-on-failure --no-tests=error
.\build\Release\checkit.exe serve
```

Stop the server before testing a package. The script creates the portable ZIP and checksum in `build`.

```powershell
pwsh -File scripts/package-windows.ps1
python scripts/test_windows_package.py
```
