# Architecture decisions

These decisions apply to the [local controller and public viewer](ARCHITECTURE.md).

## 1. Separate publication from execution

The GitHub Pages build loads a reviewed archive of four real comparisons. It has no upload workflow or worker address. The installable Linux package includes a separately built dashboard served by the same loopback listener as the API. This keeps execution authority with the operator and lets a reviewer inspect evidence without a local Docker installation.

## 2. Store evidence at stage boundaries

An interrupted check should leave a useful record without authorizing a release. The SQLite store writes the full report and its summary together after each stage. It keeps successful observations through cancellation or restart. Interrupted jobs end in ERROR after restart because replaying a partially executed workload could have side effects or measure different source revisions. Admission stops on worker storage failures. See the [protocol](PROTOCOL.md).

## 3. Give each comparison one plan and two observations

The controller and worker share one manifest for both versions. Each applicable check has a category and a zero-based test or viewport index. Stable indices let two tests share a name without losing evidence. OpenAPI assertions use the response from the corresponding GET. The controller verifies reported successes against those bodies. A missing observation, broken baseline or incomplete measurement cannot justify PASS.

Visual changes remain advisory because a designer may have changed the intended appearance. Accessibility, interaction, contract and performance checks have independent outcomes. In a partial report, missing results are listed separately from completed checks.

## 4. Bound the measured workload

One job executes at a time. Within a comparison both versions receive the same count, rate and timeout, with one active HTTP request per version. Nearest-rank percentiles require minimum sample counts. The runner and controller subtract whole microseconds so a measured increase exactly at the budget is accepted. Missing samples produce INCONCLUSIVE. These short runs measure local comparative behavior and include the overhead of any isolated transport.

## 5. Keep build profiles small and auditable

Imports require explicit authorization and enforceable resource limits. The requested profile can select a fixed TypeScript transform for a static website. It receives two read-only input trees inside the offline browser container. The build writes only to memory, records output digests and requires each browser journey to load its own output. There is no project-supplied executable, plugin, shell or package installation in this build step. See [imports](IMPORTS.md) and the [trust model](SECURITY.md) before expanding the supported inputs.
