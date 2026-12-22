---
title: "ADR-0055: Unified Typst PDF Rendering Pipeline"
date: "2026-12-22"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags: [adr, pdf, infrastructure, branding, finance]
---

# ADR-0055: Unified Typst PDF Rendering Pipeline

## Status

**Proposed** — 2026-12-22. Amends only the renderer and synthetic preview choices in [ADR-0007](2026-04-12-async-pdf-pipeline.md) and [ADR-0024](2026-09-27-legal-entity-document-branding.md). [ADR-0054](2026-12-22-structured-e-invoicing.md) owns structured documents. This proposal changes no deployed service.

## Context and inventory

At base `334c5409a`, [the worker controller](../../../apps/core-api/src/pdf-worker/pdf-worker.controller.ts) exposes seven task routes. The browser dependency also reaches other callers. The table covers the HTML-to-PDF entry points under `apps/core-api/src`. Each row is a mandatory migration and fixture boundary.

| Current owner | Output and variants to preserve |
|---|---|
| `invoices/invoice-pdf.renderer.ts`, `invoice-preview.service.ts` | Invoice, legacy v1 and v2 including branded and localized output, sales, workshop and vehicle-sale origins, STANDARD and MARGIN_SCHEME. Preserve draft watermark, issued preview rules and sold-vehicle blocks. No independent SalesOrder renderer or current v3 snapshot was found. Collective v3 is future AUT-652/AUT-4297 work. |
| `credit-notes/credit-note-pdf.service.ts` | CreditNote through the invoice renderer and credit adapter. Preserve original reference, title, branding, tax mode and full/partial amounts. |
| `workshop/workshop-pdf.renderer.ts` | Workshop order job card including check-in details and Code 128 barcode. |
| `workshop/workshop-estimate-pdf.renderer.ts` | WorkshopEstimateVersion estimate with its versioned content. |
| `warranty-claim/warranty-claim-pdf.renderer.ts` | Workshop warranty claim. |
| `tyre-storage/receipt/tyre-receipt.renderer.ts` | Tyre CHECK_IN receipt including optional signature. |
| `vehicle-stock/kaufvertrag/kaufvertrag-pdf.renderer.ts` | Vehicle-sale Kaufvertrag. |
| `purchase/purchase-order-dispatch.service.ts` | Purchase order PDF for render/dispatch. |
| `stock-transfer/stock-transfer-document.service.ts` | Packing slip and delivery note with Code 128 coverage and distinct site and status rules. |
| `reports/weekly-report/weekly-report-pdf.renderer.ts` | Weekly report. |

The last three owners and the invoice preview are outside those seven task endpoints. Replace their render calls too. Preserve their authorization, response and dispatch contracts via the same isolated render boundary. Do not silently add archival semantics to previews or reports.

- `document-branding/document-branding-preview.ts` builds synthetic AT_STANDARD and DE_STANDARD HTML for `DocumentBrandPreview` in web settings. Letterhead extraction, PDF readers, uploaded files and the autosign demo fixture are separate from document generation.
- `apps/core-web` uses browser print for inventory counts, tyre tags/preparation, workshop tote slips and loaner actions. These remain user print flows. Preserve the web Playwright dev dependency, UI smoke, full-stack, visual and job-card filename tests.
- Replace `PlaywrightBrowserService`, CommonModule wiring, page factory, page request guard, browser lifecycle in `worker-main.ts`, page options and HTML layout helpers. Retire the corresponding browser specs, cold-start and Docker version checks only with replacement coverage. Port `scripts/document-branding-visual-fixtures.ts`, invoice branding render/archive and demo cases, workshop estimate layout, workshop PDF, invoice line order, stock transfer, warranty claim, workshop estimate and all route/permission assertions. Keep PDF text and raster comparisons. Verify barcode scans. Preserve unrelated full-stack seed and browser-test infrastructure.
- `apps/core-api/Dockerfile` installs the headless shell and system libraries. `cloudbuild.yaml` builds and deploys that worker. Preserve service identity, URL propagation, queue, storage permissions and monitoring in `infra/`. No separate infrastructure renderer was found. Replace backend browser CI images, installation, `pdf-worker-image-smoke.mjs` and goldens in `.github/workflows/build.yaml`. Keep Node pin and image-size checks.

## Decision

Use [Typst 0.15.1](https://github.com/typst/typst/releases/tag/v0.15.1) for every ACP-generated PDF. Only trusted, versioned templates ship. Ordinary PDFs and hybrids share modules. pikepdf/qpdf packages the latter after native PDF/A-3b generation. There is no runtime engine switch, browser fallback or parallel rendering.

Keep Cloud Tasks → HMAC-authenticated worker → private GCS for archived documents, including retry, status checks, tenant and persisted-site scoping, create-only publication and generation/digest verification. Return existing archives byte-for-byte, even after branding or renderer changes. A missing or corrupt previously published object requires recovery. Never repair it by regeneration. Only where existing policy permits first rendering of an unarchived historical document, map its frozen schema and template version to a pinned Typst compatibility template and frozen asset generations. Missing evidence, unknown versions or digest mismatch fail closed. Never refresh from live master data. Draft previews stay ephemeral.

### Renderer isolation

1. Validate typed JSON, lengths, decimals, locale, schema, item and image bounds before spawning. Pass a fixed `snapshot.json` or JSON via `sys.inputs`. Treat every string as literal text. Forbid interpolation into source, eval, user templates, user paths, remote imports, shell invocation and dynamic package resolution.
2. Stage only the approved template modules, verified local images and one snapshot under a fresh strict `--root`. Use fixed argv, read-only inputs, private output, no symlinks or ambient credentials. Pin Typst per platform by SHA-256. Set `--ignore-system-fonts --ignore-embedded-fonts` and an explicit bundled font path. Require glyph coverage. Pin the sRGB profile digest.
3. Enforce network denial for the unprivileged compiler independently of file rooting. Keep GCS and task credentials in the orchestrator. Use an isolated process sandbox with no egress, empty package directories and bounded CPU, memory, output and temporary storage. A hard 15 s deadline kills the process tree. Discard partial files, clean up on all exits, log only safe identifiers and classify permanent invalid input separately from transient failures. Test path escape, package fetch, cross-job reads, hostile JSON and timeout in the release image.

### Branding and latency

Share header, footer, amounts, tables, page counters and legal blocks. Resolve `standard-v1` from frozen tokens, `acp-sans-v1`, both bands, logo alpha and bounded decorative text (80 mm/two lines and 100 mm/one line). Never truncate legal fields. Replace the HTML approximation in settings with server-side synthetic Typst PDF or a PNG rasterized from that PDF. Preserve admin checks, quotas, ready-logo checks and no persistence. Target warm p95 below 150 ms and 100% pixel parity for identical synthetic inputs at fixed DPI with the same rasterizer. Measure the endpoint separately from compilation.

Target 1 vCPU and 512 MiB per worker, initially concurrency 1. Enable concurrency > 1 only after testing at least two simultaneous largest jobs in Linux Cloud Run with Node, buffers, packaging, scratch space, cold starts, queue wait and failure isolation included. Require measured headroom, bounded latency and no OOM or restart. A future synchronous counter path (autosign/immediate print) needs separate approval and a measured end-to-end budget. Invoice and credit publication remains asynchronous.

## Mandatory cutover order

[AUT-4291](https://linear.app/auto-core-platform/issue/AUT-4291) coordinates three separately reviewed PRs. Close the parent after C and its acceptance evidence. Phase B changes routing in the candidate. Keep production on one revision until C has removed all browser dependencies.

| Phase and PR | Blocked by | Scope and exit criteria |
|---|---|---|
| A · [AUT-4318](https://linear.app/auto-core-platform/issue/AUT-4318) Foundation | — | Pin binary, modules, dependencies, fonts and ICC. Build the isolated JSON contract, standard-v1 modules and basic fixture harness. Prove injection, timeout and sandbox controls. Keep Playwright and existing routes unchanged. |
| B · [AUT-4319](https://linear.app/auto-core-platform/issue/AUT-4319) Migration | AUT-4318 | Migrate every inventory row. Switch all seven worker endpoints, direct callers and synthetic previews together to Typst without fallback. Cover legacy versions, locales, long text, signatures and transparent logos. Compare offline references, text, amounts, clipping and scans. Require human layout review and immutable archive tests. Include v3 if available, otherwise gate future v3 activation on its own Typst fixture under AUT-652/AUT-4297. |
| C · [AUT-4320](https://linear.app/auto-core-platform/issue/AUT-4320) Cleanup | AUT-4319 | Remove Playwright, Chromium, obsolete HTML code, browser-only OS packages, env, caches, API runtime dependencies and lockfile edges. Clean Dockerfile*, cloudbuild*.yaml and backend CI. Guard imports, transitive packages, executables and browser assets in the built worker. Run isolated smoke tests. Leave apps/core-web/e2e and frontend Playwright intact. |
| D · [AUT-4298](https://linear.app/auto-core-platform/issue/AUT-4298) Packaging | AUT-4320, AUT-4291 and AUT-4296 | Add Factur-X XMP, AF and exact XML through pikepdf/qpdf. Require the [three production gates](../02-Feature-Specs/Finance/structured-e-invoicing.md#mandatory-production-activation-gates). |

At C, pause dispatch, drain in-flight tasks, switch callers and resume against one browser-free revision. On failure pause and retain queued jobs for a corrected Typst revision. Never route individual failures to Chromium.

## Consequences

The [local spike](../02-Feature-Specs/Finance/structured-e-invoicing-spike.md) tests three German documents. It supplies neither full catalog parity nor production latency evidence. The migration replaces browser CSS with maintained modules and makes fixture approval a prerequisite. Retaining a second renderer would duplicate layout and security maintenance.
