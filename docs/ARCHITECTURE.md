# Architecture

CheckIT uses one local C++ controller on Windows or Linux. Its command line and same-origin HTTP service share a submission path, a durable job model and a decision policy. The browser UI is a React application bundled by esbuild, with an optional Three.js orthographic projection of the four stage groups. The initial static SVG also serves small screens and reduced motion.

```text
Private workspace
  React → cpp-httplib ┐
  CLI ────────────────┴→ Controller → SQLite
                            ↓
                  bounded process supervisor
                     ├→ Node validation runner → bundled loopback services
                     │                          └→ Chromium + axe for pages
                     └→ Python source adapter
                            ├→ isolated API pair → Node runner over loopback relays
                            └→ offline Playwright container → runner + static sites

Public Pages → React → recorded JSON + inline evidence
```

## Decisions

**One measured workload at a time.** A single worker serializes comparisons to reduce load interference. The next four jobs can wait. Admission beyond that returns HTTP 429. Each comparison exercises the same plan on both origins. The job worker is separate from the bounded HTTP pool.

**Explicit source profiles.** The native controller owns the accepted envelope, filesystem paths, fixed executable names, deadline and final recommendation. The service rejects extra request keys. It passes no user-selected shell code to the host. The source adapter handles the two trusted Docker profiles independently. The JS runner owns HTTP observations and browser automation so browser traces, screenshots, assertions and metrics share one result protocol. It starts two ephemeral services for bundled fixtures or, inside the website container, serves two read-only asset snapshots.

**Platform boundaries.** Windows starts the bundled Node worker through CreateProcessW. A Windows Job Object owns the entire process tree from creation and terminates it when its last handle closes. The child inherits only its three standard streams and an allowlisted environment. SQLite and the dashboard use the same protocol as Linux. The native Windows controller rejects both import options. Only the Linux controller can launch the Docker source adapter.

**Write-through stage history.** Each accepted job starts QUEUED and transitions to RUNNING, then PASS, FAIL, ERROR, INCONCLUSIVE or CANCELLED. The controller replaces a RUNNING stage with its terminal event and stores the updated report with completed evidence before moving on. Repeated cancellation of a terminal job returns the existing record. An interrupted controller marks nonterminal jobs ERROR on restart. It never resumes unknown builds or retries submissions automatically. A file lock prevents two owners of one state directory.

**Evidence before recommendation.** A runner must exit normally and send exactly one result after its stages. The controller rechecks required stages, plan cardinality, paired observations, sample coverage and browser artifacts. A known blocking regression takes precedence over an inconclusive check. Incomplete execution, malformed evidence or missing required stages are errors. The result is a scorecard, with no aggregate percentage interpreted as release quality.

**Reports travel with the run.** Each SQLite row keeps a summary and the full report, including PNG and ZIP data URLs. This avoids a separate artifact service and dangling file references. Summary reads omit paired bodies and traces. The store retains 20 recent records, with active jobs protected from eviction. Export important results before running more jobs.

## Extension boundary

A future container-image adapter can replace the preparation portion of the Python runner, taking pinned image digests from a reviewed source policy and returning only the two managed test origins. It must pass resource checks, report integrity and readiness, and clean up both origins on every exit. A remote implementation would also need an authenticated job lease, remote cancellation, tenant isolation, artifact validation and independent security review. Neither capability is enabled.
