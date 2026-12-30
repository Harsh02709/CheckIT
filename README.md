# CheckIT — by Harsh Khatri

**Will this update break something that works today?** CheckIT runs the same tests on your current version (A) and your proposed update (B). It shows what changed, which checks failed and what to fix before you release.

[**Try the live demo**](https://harsh02709.github.io/CheckIT/) · [Watch the walkthrough](https://harsh02709.github.io/CheckIT/reports/walkthrough.mp4) · [Build and test results](https://github.com/Harsh02709/CheckIT/actions)

The public demo shows four recorded comparisons. You can explore the results and download reports there. Use the local app to run tests.

## Download CheckIT

| Choose your computer | What you can run | Setup |
| --- | --- | --- |
| [**Windows x64 ZIP**](https://harsh02709.github.io/CheckIT/downloads/CheckIT-windows-x86_64.zip) | Built-in API and website examples with editable tests | [Windows guide](docs/WINDOWS.md) · [Checksum](https://harsh02709.github.io/CheckIT/downloads/CheckIT-windows-x86_64.zip.sha256) |
| [**Linux x86-64 archive**](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz) | The same examples, plus reviewed ZIPs and public GitHub versions with Docker | [Linux guide](docs/DOWNLOAD.md) · [Checksum](https://harsh02709.github.io/CheckIT/downloads/CheckIT-linux-x86_64.tar.gz.sha256) |

**On Windows**, extract the entire ZIP and double-click `checkit.exe`. Keep its window open. Node.js comes with the app. For website tests, run **Install browser.cmd** once to download Chromium. To test your own projects from Windows, see the [WSL 2 and Docker setup](docs/WINDOWS.md#test-your-own-projects-from-windows).

**On Linux**, install Node.js 22.12 or newer, extract the archive, enter the CheckIT folder and run `./checkit`. Website tests require Chromium. Both editions use [the local dashboard](http://127.0.0.1:3000/).

![CheckIT dashboard with four recorded comparisons](reports/dashboard.png)

## What does it check?

| What you want to know | What CheckIT checks |
| --- | --- |
| Does it start? | Starts both versions and waits for each one to respond within your time limit. |
| Does the API still work? | Sends the same GET requests. Checks status codes, JSON values, missing fields and data types. Can check a supported part of an OpenAPI description. |
| Can people finish a task? | Opens the site in Chromium, follows your clicks and typing, then checks the visible text. Records browser errors and failed requests. |
| Did the layout change? | Takes screenshots at your chosen screen sizes. View both versions side by side, drag a divider, or highlight changed pixels. |
| Is the page accessible? | Runs selected automated accessibility checks, including text contrast. Manual review is still important. |
| Is the update slower? | Sends a limited number of requests to both versions and compares response times and error rates against your limits. |
| What went wrong? | Shows the failed checks, changed fields, screenshots, browser traces and performance results. You can compare past runs and download an HTML or JSON report. |

For example, if a booking page used to show **Seat reserved** and the update shows **Payment pending**, the website test flags the unexpected message. A changed button colour alone is a visual change for you to review.

## Try your first comparison

1. Choose **New comparison** and select **HTTP API** or **Website**.
2. Choose **Control example** to test the same working version twice.
3. Click **Configure tests**, review the summary and click **Launch validation**. Use **Edit test details** to change the tests or load a `checkit.json` file.
4. Repeat with **Regression example** to see a known problem. Select a failed check to see the evidence. Open **Technical details** for logs or raw responses.
5. Open **Report** to save the results. Use **Compare runs** to see what changed between runs.

| Result | What to do |
| --- | --- |
| **PASS** | The required checks passed. Review any visual changes and anything your plan did not test. |
| **FAIL** | A required check failed. Inspect the evidence before releasing. |
| **INCONCLUSIVE** | Check the working version or collect more measurements, then try again. |
| **ERROR** | Fix the setup or execution problem. There is no release decision. |

CheckIT remembers saved plans in the browser. The local app keeps up to 20 recent runs. Export important reports before they expire.

## Test your own application

Use the [trusted import guide](docs/IMPORTS.md) to enable Docker on a compatible Linux system. Choose two ZIP files up to 5 MiB each, or one public GitHub repository and two branches, tags or commits. Only use versions you have reviewed and have permission to run.

- **APIs** need a dependency-free Node.js `server.mjs` entry point. See the [sample API plan](examples/api-baseline/checkit.json).
- **Websites** need a built `index.html` and local assets. A single [supported TypeScript module](docs/IMPORTS.md#optional-typescript-build) can also be built offline. See the [sample website plan](examples/web-baseline/checkit.json).

Tell CheckIT which responses and actions matter in a [test plan](docs/MANIFEST.md). It cannot guess every user journey or build an arbitrary source repository. Keep credentials and personal information out of the examples, responses and reports. Imports stay off when the required protections are unavailable.

## Run locally

For development, [download the source](https://github.com/Harsh02709/CheckIT/archive/refs/heads/main.zip) or clone the repository. See [Windows build instructions](docs/WINDOWS.md#build-from-source) for Visual Studio. On Linux use GCC 13+, glibc 2.34+, CMake 3.22+, Make, Python 3.10+, Node.js 24 and npm.

```sh
git clone https://github.com/Harsh02709/CheckIT.git
cd CheckIT
bash scripts/build.sh
bash scripts/test.sh
./build/checkit serve
```

The build installs locked dependencies and uses system Chromium or installs Playwright Chromium. On a minimal Linux system install the [browser libraries](docs/DEPLOYMENT.md).

## Command line

Stop the dashboard before using its state directory. From the Linux source checkout run the commands below separately. On Windows use `.\checkit.exe` in the extracted folder instead of `./build/checkit`.

```sh
./build/checkit compare api control > control.json
./build/checkit compare api regression > regression.json
./build/checkit compare web control > website.json
./build/checkit compare web regression > booking.json
```

The control examples should pass and the regression examples should fail. Exit codes are 0 for PASS, 1 for FAIL, 2 for ERROR and 3 for INCONCLUSIVE. Reports go to standard output and logs to standard error. See the [request format](docs/PROTOCOL.md) for custom plans.

[Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Plan schema](schemas/checkit.schema.json) · [Recorded comparisons](reports/runs.json)
