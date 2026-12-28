# CheckIT v1 • Local protocol

One C++ controller owns a private SQLite store. Requests are same-origin on loopback.
GET /api/health returns {"ok":true,"imports":false}. GET /api/runs returns a JSON array of runs (latest first). GET /api/runs/:id returns one. POST /api/runs/:id/cancel requests cancellation. All writes require X-CheckIT: 1. Errors return {"error":"message"}.
POST /api/runs accepts JSON {"project":"Atlas","kind":"api","scenario":"regression"} or scenario "control" to compare baseline with itself. Kind is "api" or "web". Optional "manifest" replaces the default test plan. GET /api/manifests/api and /api/manifests/web return the defaults.
The controller reports independent `imports` and `webImports` flags and diagnostic strings `importsReason` and `webImportsReason`. Private imports require the flag for the requested kind and an explicit manifest. Use JSON with `scenario` set to `github` and the repository fields in [imports](IMPORTS.md), or a multipart request with a JSON `request` field containing `scenario` set to `zip` and two file fields named `baseline` and `candidate`. No local paths or origins are accepted over HTTP.

Static builds read reports/runs.json with the same run array and all evidence inline.

Run format (illustrative shape, durations in milliseconds):

```json
{
 "id":1,"project":"Atlas","kind":"api","scenario":"regression","createdAt":"2026-01-01T12:00:00Z",
 "status":"FAIL","durationMs":200,"error":"",
 "stages":[{"name":"Functional","status":"PASS","durationMs":10,"message":"2 requests"}],
 "checks":[{"name":"List","category":"api","status":"FAIL","blocking":true,"message":"Expected id","baseline":{"id":1},"candidate":{}}],
 "metrics":{"baseline":{"count":50,"errors":0,"p50":1,"p95":2,"p99":null,"samples":[1,2]},"candidate":{}}
}
```

Run statuses QUEUED, RUNNING, PASS, FAIL, ERROR, INCONCLUSIVE, CANCELLED. Stages can also be SKIPPED. Check categories api, contract, performance, browser, accessibility, visual. Visual baseline and candidate are PNG data URLs. Metrics optional. Status reflects observed checks, with required missing evidence preventing PASS.

The controller runs `node runners/run.mjs <request-file>` at the project root. Stdout is NDJSON. Emit {"stage":{...}} on each stage start and completion (same name), then {"result":{"checkCount":N}} once. A nonzero exit or incomplete protocol is an execution error. Built-in manifests live in examples/api-baseline/checkit.json and examples/web-baseline/checkit.json.

Each completed test stage carries its own evidence. For example, a Functional stage has an `evidence.checks` array of paired observations. Performance also includes `evidence.metrics`. The controller appends observations to the run, stores zero-based `checkRefs` on the stage and removes the inline evidence from diagnostic events. The full report and its summary are updated in a single SQLite statement. Older reports can omit stage references.

The final `result.checkCount` must match the number of recorded checks. A normal exit, all required stages, the complete set of planned observations and consistent evidence are required before a release decision. On interruption, already completed observations stay available for diagnosis. A partial report cannot authorize a release.
