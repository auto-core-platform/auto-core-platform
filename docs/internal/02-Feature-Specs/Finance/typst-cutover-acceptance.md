---
title: "Typst cutover: acceptance record (AUT-4291)"
date: "2026-12-25"
module: finance
status: reference
linear-project: ""
linear-milestone: ""
tags: [finance, pdf, acceptance]
---

# Typst cutover: acceptance record (AUT-4291)

Evidence for [ADR-0055](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md) Phases A to C, taken at `89ce0fed9` plus the two template fixes below. The worker memory findings of [#3724](https://github.com/auto-core-platform/auto-core-platform/pull/3724) are included. `main` was then merged at `ba3be3bde` and the unit suites and PDF e2e specs rerun; the images and timings below are from before that merge. **It records no activation gate as passed.** G1 rendering needs Cloud Run runs, G3 needs named human approval.

## Phases

| Phase | Merged | Result of this check |
|---|---|---|
| A · AUT-4318 | [#3536](https://github.com/auto-core-platform/auto-core-platform/pull/3536) | Typst pin, sandbox, JSON contract and harness present. |
| B · AUT-4319 | [#3633](https://github.com/auto-core-platform/auto-core-platform/pull/3633) | Documents and previews render with Typst. Related unit suites and PDF e2e specs pass locally. |
| C · AUT-4320 | [#3709](https://github.com/auto-core-platform/auto-core-platform/pull/3709) | No browser import, production dependency or image file. `apps/core-web/e2e` keeps Playwright. |

## Shipping images

Both targets of `apps/core-api/Dockerfile` were built locally. Only the builder stage was changed (full Node image instead of `apt-get`, proxy CA); the runtime stages are as shipped.

| Check | `worker` | `api` |
|---|---|---|
| `check-no-browser.mjs --image` | pass | pass |
| Typst smoke without network | pass | pass |
| Sandbox refuses a socket (user `node`) | pass | pass |
| gzip size | 319 MB | 319 MB |

## Licenses and fonts

Scan of both built images:

- No third-party npm package declares AGPL (520 packages per image). ACP's own manifests (`package.json`, `apps/core-api/package.json`) declare `AGPL-3.0-or-later` and are copied into both images, so the reviewer of the release inventory has to treat its zero-AGPLv3 rule as one for third-party components or decide otherwise. The only package without a `license` field is the generated Prisma client.
- Of the copyright files of the 80 OS packages, only the one of `base-files` mentions AGPL, where it lists the common license texts.
- `/opt/typst` holds Typst 0.15.1 (Apache-2.0, binary SHA-256 equal to `typst-pin.json`) with `LICENSE` and `NOTICE`, and the sandbox launcher built from `native/typst-sandbox.c`.
- Fonts are the two Noto Sans files (OFL-1.1) and the sRGB profile (CC0); hashes equal `asset-manifest.json`. The images hold no system font.

For the reviewer, none of them a third-party AGPL package:

- `@nestjs/observe` 0.3.31 has its own license, which ties its use to the vendor's hosted service. It is not part of the PDF pipeline.
- LGPL: `libvips` (through `sharp`) and `libheif-js`. Source-available FSL-1.1: `sentry` (CLI package).

This is a package and file scan, not a signed SBOM.

## Local measurements (not G1)

Worker image, Docker limits 1 CPU and 512 MiB, 100-line invoice and credit note with logo, 20 rounds per level. x86_64 development container, no Cloud Run, no queue, no storage.

The script loads only the invoice renderer, so **peak memory leaves out the worker application** and says nothing about sizing. The [Cloud Run measurement in ADR-0055](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md#worker-memory-on-cloud-run-2026-12-25) found about 355 MiB for Node alone and set the worker to 1 GiB.

| Concurrency | Warm p50 | Warm p95 | Max | Peak memory |
|---|---|---|---|---|
| 1 | 164–172 ms | 204–212 ms | 236 ms | 158 MiB |
| 2 | 215–279 ms | 367–374 ms | 424 ms | 159 MiB |
| 4 | 424–460 ms | 729–753 ms | 894 ms | 163 MiB |

The first render of a process took up to 443 ms. No run was killed. The branding preview document took p95 34 ms (AT) and 35 ms (DE) warm, against the 150 ms target.

## Visual check

`test/invoice-branding-render.e2e-spec.ts` renders 17 invoice and credit note fixtures. With `DOCUMENT_BRANDING_VISUAL_ARTIFACT_DIR` set, it keeps the PDFs and a `manifest.json` for review. Both 100-line fixtures have 8 pages. A spot check of rendered pages found two defects, fixed with this record:

| Defect | Test in `pdf-typst/typst-renderer.spec.ts` |
|---|---|
| A colour band set to `none` (the default) printed an empty box with a black outline on every letterhead page. | "paints the header band %s and the footer band %s" |
| The rule above the gross total touched the figures. | "keeps the rule above the total clear of the figures" |

Both fixes are defect fixes within `standard-v1` and keep the renderer version `invoice-brand-v1`, although the total row is now slightly higher. The [branding specification](document-branding-and-letterhead.md#preset-and-protected-content) reserves a new version for later geometry changes; this is not one of those. Stored archives are unaffected.

The spot check is not the G3 approval. It did not cover job card, estimate, warranty claim, tyre receipt, sales contract, purchase order, stock transfer or weekly report pages.

## Open before the gates pass

| Item | Needed from |
|---|---|
| G3: named, dated design and tax-adviser approval of the release fixtures per seller, all document types. For design: bands are 2 mm inside the margins (the HTML layout had 3 mm over the full width). | Product Owner, tax adviser |
| Cloud Run staging: the runtime accepts the sandbox seccomp filter in the `api` image. It is shown for the `worker` image only (ADR-0055 measurement). Note that `cloudbuild.staging.yaml` deploys `api` with 512 MiB, production with 1 GiB. | Operator |
| G1 rendering on Cloud Run: cold replacement, the 100-line invoice and credit note and the largest fixtures at concurrency 1 and 2, `core-api` renders under normal load, queue wait, timeouts, restarts. The ADR-0055 measurement covers check-in protocols with photos, without database or storage. | Operator |
| Release SBOM with notices for both images, reviewed. | Operator |
| Controlled queue cutover and proof that existing archives stay readable. | Operator |
| Multipage preview on iOS Safari 16. | Manual QA |
