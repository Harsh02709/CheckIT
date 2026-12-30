# CheckIT v1 local protocol

The controller reserves one IPv4 loopback port. A second instance requires a different port and state directory. Use the same origin and send `X-CheckIT: 1` on every write. The service does not accept caller-selected origins, host paths, shell commands or build instructions.

| Method and path | Response |
| --- | --- |
| `GET /api/health` | Worker availability, controller `platform` (`linux` or `windows`), queue and retention limits, independent `imports` and `webImports` flags, `importsReason` and `webImportsReason` |
| `GET /api/manifests/api` or `GET /api/manifests/web` | A version 1 plan for the selected example |
| `POST /api/runs` | HTTP 202 and a queued run, including its numeric ID |
| `GET /api/runs` | Summaries in newest-first order. Each check omits the paired bodies and trace data |
| `GET /api/runs/:id` | Current full report with all evidence persisted so far |
| `POST /api/runs/:id/cancel` | Cancellation request or the existing terminal run |

For a bundled example, submit JSON with `project`, `kind` (`api` or `web`) and `scenario` (`control` or `regression`). An optional `manifest` replaces the default plan.

```sh
curl -fsS -H 'X-CheckIT: 1' -H 'Content-Type: application/json' \
  --data '{"project":"Atlas","kind":"api","scenario":"regression"}' \
  http://127.0.0.1:3000/api/runs
```

[Trusted imports](IMPORTS.md) require authorization for the requested profile and an explicit manifest. Submit a JSON request with `scenario` set to `github` and the repository fields, or a multipart request with a JSON `request` field containing `scenario` set to `zip` and two file fields named `baseline` and `candidate`.

Controller errors include an `error` message. A full queue returns 429. Insufficient disk at admission returns 507. If the worker stops after a storage or cleanup failure, health and new submissions return 503. Existing reports remain readable while the database is available. If a queued cancellation cannot be saved, the worker stops taking new jobs, including the cancelled input. If only cleanup fails, the saved cancellation remains terminal. Resolve the underlying error before restarting. A request accepted into the queue can still fail during configuration or execution.

## Reports and decisions

A run moves from QUEUED to RUNNING and then PASS, FAIL, INCONCLUSIVE, ERROR or CANCELLED. An interrupted job becomes ERROR on restart. Each stage has a name, status, diagnostic message and duration in milliseconds. SKIPPED records an inapplicable stage. A check includes its category, blocking policy, outcome, message and paired observations. Its zero-based index identifies the planned API test or viewport, independent of the display name. Performance uses index zero.

API checks record HTTP status, parsed body when available and errors. New observations with a parsed body include `jsonContentType`, a boolean derived from the response media type. Contract observations carry detected field types and whether an inline OpenAPI response was evaluated. Browser checks include trace ZIPs. For a TypeScript build the Build stage records `outputDigests.baseline` and `outputDigests.candidate`. A successful journey needs `compiledScriptLoaded` and a matching `executedSha256` from Chromium coverage on each side. Visual checks contain PNG data URLs and measured pixel differences. See [recorded runs](../reports/runs.json) for full exported examples. Older recordings can omit indices, media type flags and stage references.

For imported sources the completed Source intake stage includes `archiveDigests`, a pair of SHA-256 values keyed by `baseline` and `candidate`. Successful GitHub extraction records a `commits` pair containing the two resolved commit IDs. A full requested commit ID must match that side’s resolved ID. The test plan and requested GitHub refs and directories remain in the run. The dashboard and exported report show these identifiers together under **Source versions**. Older runs may only have text in the execution log.

## Worker events

From the project root the controller starts `node runners/run.mjs <request-file>` for built-in profiles or the [source adapter](IMPORTS.md) for imports. Standard output is newline-delimited JSON. The worker sends a `stage` object on each start and completion with the same name. Each completed test stage carries an `evidence.checks` array. Performance also includes `evidence.metrics`. The controller appends observations to the run, stores zero-based `checkRefs` on the stage and removes the inline evidence from diagnostic events. The full report and summary are updated in a single SQLite statement.

Exactly one final `result` object must contain a `checkCount` matching the number of recorded checks. The controller requires normal process exit, all applicable stages, full planned coverage and consistent evidence. It cross-checks successful API assertions against the paired responses, validates browser artifacts and recomputes p50, p95, p99 and the error rate before evaluating the configured budgets. API assertions reject malformed UTF-8 even if decoding with replacement characters would yield valid JSON. A protocol error blocks approval. Completed observations remain available after interruption.
