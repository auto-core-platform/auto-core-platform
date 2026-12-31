---
title: "ADR-0055: Unified Typst PDF Rendering Pipeline"
date: "2026-12-22"
status: accepted
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags: [adr, pdf, infrastructure, branding, finance]
---

# ADR-0055: Unified Typst PDF Rendering Pipeline

## Status

**Accepted** — 2026-12-23 (Product Owner, Dejan Dosenovic). Acceptance covers the design, including the [location of synchronous renders and the preview formats](#synchronous-renders-and-previews). It approves no production activation: gates G1 to G3 stay open. Amends only the renderer, the location of synchronous renders and the preview formats in [ADR-0007](2026-04-12-async-pdf-pipeline.md) and [ADR-0024](2026-09-27-legal-entity-document-branding.md). [ADR-0054](2026-12-22-structured-e-invoicing.md) owns structured documents. Phase A merged ahead of acceptance in [#3536](https://github.com/auto-core-platform/auto-core-platform/pull/3536). It ships the toolchain in the worker image. No caller uses it.

## Context and inventory

At base `334c5409a`, [the worker controller](../../../apps/core-api/src/pdf-worker/pdf-worker.controller.ts) exposes seven task routes. The browser dependency also reaches other callers. The table covers the HTML-to-PDF entry points and HTML document previews under `apps/core-api/src`, rechecked against main at `7057b9e26`. Each row is a mandatory migration and fixture boundary.

| Current owner | Output and variants to preserve |
|---|---|
| `invoices/invoice-pdf.renderer.ts`, `invoice-preview.service.ts` | Invoice, legacy v1 and v2 including branded and localized output, sales, workshop and vehicle-sale origins, STANDARD and MARGIN_SCHEME. Preserve sold-vehicle blocks. The preview service returns HTML today for drafts and issued invoices. No independent SalesOrder renderer or current v3 snapshot was found. Collective v3 is future AUT-652/AUT-4297 work. |
| `credit-notes/credit-note-pdf.service.ts` | CreditNote through the invoice renderer and credit adapter. Preserve original reference, title, branding, tax mode and full/partial amounts. |
| `workshop/workshop-pdf.renderer.ts` | Workshop order job card including check-in details and Code 128 barcode. |
| `workshop/workshop-estimate-pdf.renderer.ts` | WorkshopEstimateVersion estimate with its versioned content. |
| `workshop/workshop-estimate-pdf.service.ts` `renderDraftPreview`, `workshop-estimate-pdf.layout.ts` `buildWorkshopEstimateHtmlPreview` | Estimate draft preview, `GET workshop/estimates/:versionId/preview`. Returns watermarked HTML today and shares the layout file with the estimate PDF. |
| `warranty-claim/warranty-claim-pdf.renderer.ts` | Workshop warranty claim. |
| `tyre-storage/receipt/tyre-receipt.renderer.ts` | Tyre CHECK_IN receipt including optional signature. |
| `vehicle-stock/kaufvertrag/kaufvertrag-pdf.renderer.ts` | Vehicle-sale Kaufvertrag. |
| `purchase/purchase-order-dispatch.service.ts` | Purchase order PDF for render/dispatch. |
| `stock-transfer/stock-transfer-document.service.ts` | Packing slip and delivery note with Code 128 coverage and distinct site and status rules. |
| `reports/weekly-report/weekly-report-pdf.renderer.ts` | Weekly report. |
| `document-branding/document-branding-preview.ts` | Synthetic AT_STANDARD and DE_STANDARD branding preview for web settings. Returns HTML today. |

Six callers are outside those seven task endpoints: purchase order, stock transfer, weekly report, and the invoice, estimate draft and branding previews. Replace their render calls too, through the same isolated render boundary. Preserve authorization and dispatch for all six. Preserve response contracts only where the endpoint or tool already delivers a PDF: purchase order, stock transfer and weekly report. The three previews return HTML and change format as [decided below](#synchronous-renders-and-previews). Do not silently add archival semantics to previews or reports.

- Letterhead extraction, PDF readers, uploaded files and the autosign demo fixture are separate from document generation.
- `apps/core-web` uses browser print for inventory counts, tyre tags/preparation, workshop tote slips and loaner actions. These remain user print flows. Preserve the web Playwright dev dependency, UI smoke, full-stack, visual and job-card filename tests.
- Replace `PlaywrightBrowserService`, CommonModule wiring, page factory, page request guard, browser lifecycle in `worker-main.ts`, page options and HTML layout helpers. Retire the corresponding browser specs, cold-start and Docker version checks only with replacement coverage. Port `scripts/document-branding-visual-fixtures.ts`, invoice branding render/archive and demo cases, workshop estimate layout, workshop PDF, invoice line order, stock transfer, warranty claim, workshop estimate, the three preview suites and all route/permission assertions. Keep PDF text and raster comparisons. Verify barcode scans. Preserve unrelated full-stack seed and browser-test infrastructure.
- `apps/core-api/Dockerfile` installs the headless shell and system libraries. `cloudbuild.yaml` builds and deploys that worker and the `api` image, which has no browser binary. `cloudbuild.staging.yaml` deploys only the `api` image. Preserve service identity, URL propagation, queue, storage permissions and monitoring in `infra/`. No separate infrastructure renderer was found. Replace backend browser CI images, installation, `pdf-worker-image-smoke.mjs` and goldens in `.github/workflows/build.yaml`. Keep Node pin and image-size checks.

## Decision

Use [Typst 0.15.1](https://github.com/typst/typst/releases/tag/v0.15.1) for every ACP-generated PDF. Only trusted, versioned templates ship. Ordinary PDFs and hybrids share modules. pikepdf/qpdf packages the latter after native PDF/A-3b generation. There is no runtime engine switch, browser fallback or parallel rendering.

Keep Cloud Tasks → HMAC-authenticated worker → private GCS for archived documents, including retry, status checks, tenant and persisted-site scoping, create-only publication and generation/digest verification. Return existing archives byte-for-byte, even after branding or renderer changes. A missing or corrupt previously published object requires recovery. Never repair it by regeneration. Only where existing policy permits first rendering of an unarchived historical document, map its frozen schema and template version to a pinned Typst compatibility template and frozen asset generations. Missing evidence, unknown versions or digest mismatch fail closed. Never refresh from live master data. Draft previews stay ephemeral.

### Renderer isolation

1. Validate typed JSON, lengths, decimals, locale, schema, item and image bounds before spawning. Pass a fixed `snapshot.json` or JSON via `sys.inputs`. Treat every string as literal text. Forbid interpolation into source, eval, user templates, user paths, remote imports, shell invocation and dynamic package resolution.
2. Stage only the approved template modules, verified local images and one snapshot under a fresh strict `--root`. Use fixed argv, read-only inputs, private output, no symlinks or ambient credentials. Pin Typst per platform by SHA-256. Set `--ignore-system-fonts --ignore-embedded-fonts` and an explicit bundled font path. Require glyph coverage. Pin the sRGB profile digest.
3. Enforce network denial for the unprivileged compiler independently of file rooting. Keep GCS and task credentials in the orchestrator. Use an isolated process sandbox with no egress, empty package directories and bounded CPU, memory, output and temporary storage. A hard 15 s deadline kills the process tree. Discard partial files, clean up on all exits, log only safe identifiers and classify permanent invalid input separately from transient failures. Test path escape, package fetch, cross-job reads, hostile JSON and timeout in the release image.

### Synchronous renders and previews

**Execution location.** Archived documents keep rendering in the worker. The six callers outside the task endpoints render inside `core-api`, in the request, through the same `TypstRenderer` module. Phase A copies the Typst binary and sandbox launcher (`/opt/typst`, `TYPST_HOME`) only into the `worker` image. Phase B copies them into the `api` image and registers the renderer there. Fonts, ICC profile and templates already ship with `dist` in both images. In production the seven archived document types never fall back to an inline render in `core-api`. The [ADR-0007](2026-04-12-async-pdf-pipeline.md) dispatch rule stands.

- Today purchase order, stock transfer and weekly report start Chromium from `core-api`, but the `api` image installs no browser. Phase B must prove these three on the built `api` image. Before migrating templates it must also prove on Cloud Run staging that the runtime accepts the sandbox seccomp filter in the `api` image. If it does not, stop and revisit the isolation design for both services.
- `core-api` runs at concurrency 40 with 2 GiB (1 GiB until 2026-12-30). Limit it to one compile per instance until G1 supports more. Bound the wait for that slot and answer 503 when it expires. Job directories in `/tmp` count against instance memory.
- Rejected: a synchronous call to the worker. It would need a second authenticated route, `run.invoker` for the `core-api` identity and a worker in staging. Interactive previews would also wait behind queued jobs and cold starts on a service with concurrency 1 and no minimum instance.
- The merged renderer runs only on Linux and fails closed elsewhere. Local rendering on macOS or Windows needs a Linux container after the cutover.

**Response format.** Every preview shows the PDF from the shared templates. No HTML or PNG variant remains.

| Preview | New response | Preserve |
|---|---|---|
| Invoice, `GET invoices/:id/preview` | `application/pdf`, inline, `Cache-Control: no-store`. Remove `InvoicePreviewDto`. | Permission, tenant and site scope (404 otherwise). Drafts come from current lines without issuance locks and carry the localized DRAFT/ENTWURF watermark. Issued invoices come from the resolved snapshot without a watermark. |
| Estimate draft, `GET workshop/estimates/:versionId/preview` | `application/pdf`, inline, `Cache-Control: no-store`. Remove `WorkshopEstimatePreviewDto`. | DRAFT only, 409 `ESTIMATE_PREVIEW_NOT_DRAFT` otherwise. Permission, tenant and site scope, watermark, document locale, placeholders for missing customer fields, frozen-logo digest check and 20 requests per minute and user. |
| Branding, `POST legal-entities/:legalEntityId/document-branding/preview` | JSON as today. `pdfBase64` replaces `html` in `DocumentBrandPreviewResponseDto`. `warnings` and `themeHash` stay. | Admin check, 30 requests per minute and user, request and response size limits, ready-logo check, sample marking and a single page. |

No preview stores a document, number, snapshot, archive or PDF pointer. Limit the invoice preview, which has no limit today, to 20 requests per minute and user like the estimate preview, because each request now starts a compiler.

Phase B regenerates `openapi.json` and the web types and changes `EstimatePreviewDialog.tsx`, `InvoicePreviewDialog.tsx`, `DocumentBrandingSettings.tsx` and their API clients. The dialogs load the PDF as a blob and show it in a frame through an object URL. The empty `sandbox` and `srcDoc` go away because Chromium does not run its PDF viewer in a sandboxed frame. The frame shows only PDFs from this renderer, never uploaded files. iOS Safari [shows only the first page of a framed PDF](https://bugs.webkit.org/show_bug.cgi?id=253671). Both document dialogs therefore offer a registered action that opens the full PDF in a new tab, using the existing `openDocumentInNewTab` helper. Test a multipage draft on iOS Safari 16. Move text and watermark assertions from the web frame to PDF text extraction in the API tests. Update the [branding specification](../02-Feature-Specs/Finance/document-branding-and-letterhead.md) in the same PR.

PNG pages were rejected as the preview format. They display in every browser but add a rasterizer and a multipage response, and lose selectable text.

### Branding and latency

Share header, footer, amounts, tables, page counters and legal blocks. Resolve `standard-v1` from frozen tokens, `acp-sans-v1`, both bands, logo alpha and bounded decorative text (80 mm/two lines and 100 mm/one line). Never truncate legal fields. Replace the HTML approximation in settings with the synthetic Typst PDF. Target warm p95 below 150 ms and 100% pixel parity for identical synthetic inputs, rasterized in tests at fixed DPI with the same rasterizer. Measure the endpoint separately from compilation.

Run the worker with 1 vCPU and 1 GiB, initially concurrency 1. The first target of 512 MiB was measured on Cloud Run on 2026-12-25 and is too small, see [the measurement](#worker-memory-on-cloud-run-2026-12-25). Enable concurrency > 1 only after testing at least two simultaneous largest jobs in Linux Cloud Run with Node, buffers, packaging, scratch space, cold starts, queue wait and failure isolation included. Require measured headroom, bounded latency and no OOM or restart. Size `core-api` separately with synchronous renders under normal API load. A future synchronous counter path (autosign/immediate print) needs separate approval and a measured end-to-end budget. Invoice and credit publication remains asynchronous.

### Worker memory on Cloud Run (2026-12-25)

Measured in `europe-west3` with the worker image of commit `ddbe7417`, the real worker module without a database, 1 vCPU and one instance. The job was the check-in protocol with synthetic 2048 × 1536 px photos of about 0.7 MB each. Memory is the resident size of Node plus Typst.

| Memory | Result |
|---|---|
| 512 MiB | Node alone uses about 355 MiB after the start. A protocol without photos peaks at 466 to 483 MiB. Two of five protocols with 1 to 40 photos ended the instance (`Memory limit of 512 MiB exceeded`), one of them with 10 photos. |
| 768 MiB, one job at a time | Up to 80 photos: no failure, peak 633 MiB. |
| 1 GiB, one job at a time | Up to 80 photos: no failure, peak 641 MiB. |
| 1 GiB, concurrency 4 | Overlapping protocols with 40 and 80 photos: no failure of a started job, peak 720 MiB. Extra requests got 429, because the test allowed only one instance. |

The Typst sandbox works on Cloud Run: the process inside it cannot open a socket, and the image smoke test passes there with the same golden output as in CI. The photos repeat ten different pictures, so a protocol with only different photos needs slightly more. Loading from Cloud Storage and the database were not part of the measurement.

### Document size (2026-12-31)

The limits of one document stay at 2,000 table rows, 1 MiB of JSON and 15 seconds. Measured in CI with a collective invoice (AUT-4537) of ten lines per delivery note, on a runner that ran other tests at the same time:

| Lines | Render time |
|---|---|
| 500 | 2.8 to 3.6 s |
| 1,000 | 5.5 to 6.6 s |
| 2,000 | 8.8 to 14.8 s |
| 5,000 | not done after 20 s |

The time grows with the number of rows. Several tables instead of one, or headings that do not repeat, did not make it clearly faster. A collective invoice therefore has at most 250 deliveries and 1,000 lines.

## Mandatory cutover order

[AUT-4291](https://linear.app/auto-core-platform/issue/AUT-4291) coordinates three separately reviewed PRs. Close the parent after C and its acceptance evidence. Phase B changes routing in the candidate. Keep production on one revision until C has removed all browser dependencies.

| Phase and PR | Blocked by | Scope and exit criteria |
|---|---|---|
| A · [AUT-4318](https://linear.app/auto-core-platform/issue/AUT-4318) Foundation | — | Pin binary, modules, dependencies, fonts and ICC. Build the isolated JSON contract, standard-v1 modules and basic fixture harness. Prove injection, timeout and sandbox controls. Keep Playwright and existing routes unchanged. Merged in #3536. |
| B · [AUT-4319](https://linear.app/auto-core-platform/issue/AUT-4319) Migration | AUT-4318 | Migrate every inventory row. Switch all seven worker endpoints, the three direct callers and the invoice, estimate draft and branding previews together to Typst without fallback. Ship the toolchain in the `api` image. Change the preview DTOs, OpenAPI, web types and dialogs. Cover legacy versions, locales, long text, signatures and transparent logos. Compare offline references, text, amounts, clipping and scans. Require human layout review and immutable archive tests. Include v3 if available, otherwise gate future v3 activation on its own Typst fixture under AUT-652/AUT-4297. |
| C · [AUT-4320](https://linear.app/auto-core-platform/issue/AUT-4320) Cleanup | AUT-4319 | Remove Playwright, Chromium, obsolete HTML code, browser-only OS packages, env, caches, API runtime dependencies and lockfile edges. Clean Dockerfile*, cloudbuild*.yaml and backend CI. Guard imports, transitive packages, executables and browser assets in the built worker. Run isolated smoke tests on both images. Pass the rendering part of G1. Leave apps/core-web/e2e and frontend Playwright intact. |
| D · [AUT-4298](https://linear.app/auto-core-platform/issue/AUT-4298) Packaging | AUT-4320, AUT-4291 and AUT-4296 | Add Factur-X XMP, AF and exact XML through pikepdf/qpdf. Pass the packaging part of G1. Require the [three production gates](../02-Feature-Specs/Finance/structured-e-invoicing.md#mandatory-production-activation-gates). |

At C, pause dispatch, drain in-flight tasks, switch callers and resume against one browser-free revision. On failure pause and retain queued jobs for a corrected Typst revision. Never route individual failures to Chromium.

## Consequences

The [local spike](../02-Feature-Specs/Finance/structured-e-invoicing-spike.md) tests three German documents. It supplies neither full catalog parity nor production latency evidence. The migration replaces browser CSS with maintained modules and makes fixture approval a prerequisite. Retaining a second renderer would duplicate layout and security maintenance.
