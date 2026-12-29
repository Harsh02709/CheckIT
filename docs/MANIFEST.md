# CheckIT validation plans

Use the same plan for both versions. A JSON plan describes assertions and a bounded workload. It cannot provide executable commands, arbitrary hosts, browser scripts or secrets. See [the schema](../schemas/checkit.schema.json), [inventory API plan](../examples/api-baseline/checkit.json) and [rail booking plan](../examples/web-baseline/checkit.json).

## Execution profiles

- **Built-in API** uses the reviewed Atlas HTTP handlers. The runner opens two ephemeral loopback listeners and hashes each source file for the activity log. The handlers require only Node built-ins.
- **Built-in website** serves the reviewed Waypost pages locally. Chromium loads one clean context per version and viewport. The local browser runner is suitable only for these trusted fixtures.
- **Imported website** serves local assets inside an offline Playwright container. Optional `"build": "typescript"` transforms one root `app.ts` into a browser module in memory. Omit this field for prebuilt sites. See [source profiles and limits](IMPORTS.md).
- **Imported API** expects the source adapter to provision both services. The runner receives two controller-issued IPv4 loopback origins and never imports application code from either source. No arbitrary build or start instruction is supported.

In a control comparison two instances of the same baseline run independently. Regression comparisons use the bundled candidate. Editing a fixture changes the comparison itself. Keep reviewed fixture source and validation code distinct from uploaded artifacts.

## Common fields

Set `version` to 1 and `kind` to `api` or `web`. Set `readyPath` to an endpoint returning HTTP 2xx on both versions. A readiness failure within the five-second polling window is an execution error. Paths start with one slash, use a limited URL character set and resolve within the assigned origin. HTTP requests use GET without automatic redirects. Each response is capped at 32 KiB. Optional `timeoutMs` sets the API request and browser action deadline from 100 to 3,000 ms, default 1,500. The plan is limited to 32 KiB and 24 levels of nesting.

A failing baseline assertion makes that check inconclusive. A candidate violating an assertion that the baseline passed produces a failure. Missing browser binaries, unavailable services, malformed plans and runner crashes are execution errors. Transport errors during functional tests are execution errors except an expired request deadline, which fails the relevant assertion.

## HTTP checks

Use **Add check** and **Edit assertions** in the dashboard or provide one to ten `tests` in JSON. Each requires a name, path, expected status and a JSON response with an application/json content type. The following fields support additional assertions.

| Field | Meaning |
| --- | --- |
| `body` | Exact JSON equality, including array order |
| `fields` | Map of dotted paths to exact values |
| `required` | Map of dotted paths to required JSON types |
| `optional` | Type assertions applied only if the field exists |
| `openapi` | Top-level inline OpenAPI 3.1 response contract |

Use UTF-8 JSON with unique keys in every object. CheckIT rejects duplicate keys, including equivalent escaped spellings, and numbers that would change value when serialized as JavaScript numbers. For example, `4.20e1` is a valid representation of `42`. A response containing `41.999999999999999999` cannot satisfy the same assertion by rounding. Use strings for high-precision decimals. The controller rejects ambiguous requests before scheduling a comparison. An ambiguous response fails its assertion on the affected side.

Dotted paths select JSON object members and zero-based decimal array indices such as `items.0.id`. Array metadata such as `length` is unavailable. Encode integers outside the JavaScript safe range (±9,007,199,254,740,991) as strings. Type names are object, array, integer, number, string, boolean and null. The supported OpenAPI subset is exact GET paths, explicit response codes and application/json schemas containing type, properties, required, items and boolean additionalProperties. Every declared response must correspond to a test. No external references, parameter resolution or arbitrary schema expressions are evaluated. See the example for nesting. Use non-sensitive fixtures since response bodies are included verbatim in reports.

### Authentication

Add `"authentication": "job-bearer"` to an API manifest to send a temporary bearer credential with readiness, functional and load requests. Both versions receive the same new credential for the comparison. The test inventory requires it in this mode. Imported applications can verify it against `CHECKIT_TEST_BEARER` inside the disposable container. A successful authorized call does not prove that an application rejects anonymous traffic. Test the unauthenticated case separately with an expected 401.

No real service keys, passwords or personal tokens belong in a manifest. The runner rejects responses that directly echo the test credential. This protection cannot detect every transformation of a credential.

## Website checks

Specify a named `journey` with a path and one to eight steps. Each step uses a simple element, class or ID selector and exactly one action. Use `click: true` for a click, `fill` for text input and `text` for an exact assertion of trimmed visible text. At least one text assertion is mandatory. Actions execute in order. A text assertion waits up to `timeoutMs` for a visible match, including after a re-render. If the text stays wrong, the last visible value is evidence. A selector that never becomes visible stops the journey for that viewport. The runner collects console errors, page exceptions and network failures through the screenshot, trace and optional script coverage. The subsequent axe scan has its own results.

The runner captures screenshots after the journey across one to three `viewports` and runs axe-core scans for WCAG 2.0 A/AA and 2.1 AA tags. Recorded manual-review items remain visible. Automated checks cannot establish complete accessibility compliance. Pixelmatch compares the two images at a per-pixel sensitivity of 0.1. A changed pixel percentage exceeding `maxChangedPercent` produces an advisory finding and never blocks release by itself.

Browser evidence includes PNG screenshots and downloadable Playwright ZIP traces with DOM snapshots and network metadata. Trace stack filenames are reduced to basenames. Use only non-sensitive test values. Inspect a downloaded trace from the runners directory with `npx playwright show-trace /path/to/trace.zip`.

## Performance and reliability

`performance` requires a path, count (1–120), rps (1–20) and maxP95IncreaseMs (0–3,000). Optional maxErrorPercent defaults to zero. Both versions receive the same workload in parallel using one active socket per version and no catch-up bursts. Timeouts, connection failures and non-2xx responses count as errors. Samples include complete response time or elapsed time to failure, measured using a monotonic clock. Connections are reused where possible.

The configured count divided by rps must not exceed six seconds. Each workload reserves time for the full request timeout before its 9.5-second deadline. Latencies are measured to the nearest microsecond. The p95 increase is computed in whole microseconds before comparison to the millisecond budget. Nearest-rank p50, p95 and p99 need 2, 20 and 100 observations respectively. Missing percentiles are null. An incomplete workload, fewer than 20 samples per side or an unreliable baseline yields INCONCLUSIVE. The candidate exceeds its budget if the p95 increase or error percentage is strictly greater than its configured limit. These are short local probes sensitive to machine load, unsuitable for capacity planning.
