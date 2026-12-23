---
title: "Structured E-Invoicing — packaging, preflight and numbering spike"
date: "2026-12-22"
module: Finance
status: draft
tags: [finance, spike, pdf, en-16931]
---

# Structured E-Invoicing — packaging, preflight and numbering spike

**Decision for the [outbound specification](structured-e-invoicing.md).** Complete [ADR-0055](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md) before hybrid packaging. Typst 0.15.1 is the only renderer. Use pikepdf/qpdf for hybrids and a separate warm private KoSIT service outside locks. No commercial SDK. A sequence preview reserves nothing.

The local evidence supports a prototype. It does **not** certify Factur-X 1.10 or production fit on Cloud Run. No customer data, production credentials or cloud resources were used.

## Method and resource boundary

Baseline [334c5409a](https://github.com/auto-core-platform/auto-core-platform/commit/334c5409a81c68c191d92da5e1b773bd053f5c0a), Windows x64, Node 22.18, Python 3.13, Java 21.0.8. The launcher restricted affinity to one logical CPU and assigned the child process tree to a Windows Job Object with a 512 MiB commit limit. Timings use a monotonic wall clock. Peaks are Job Object committed memory, including child processes after assignment, excluding the launcher. Child assignment follows process creation. This is neither Linux cgroup memory nor a Cloud Run CPU quota. Localhost client overhead is included in warm samples. No production API, queue, storage, concurrent tenants or cold container startup were simulated.

## Typst 0.15.1 and standard-v1

[Source and reproduction](typst-spike/README.md). Three DE snapshots derived from the same synthetic branded fixture, each with 100 long lines. The template renders seller, buyer, vehicle, bank, service and issue dates, due date, terms where applicable, notes, repeated headers, totals and page counters. Both frozen band colours and the transparent 120 × 360 PNG are present. Decorative text is measured and ellipsized within 80 mm/two lines and 100 mm/one line. The credit shows Stornorechnung and the original number and date matching BG-3. The margin case contains the DE legal note and gross only. It never enters CII or packaging.

| Two runs, one logical CPU | Wall ms (A / B) | Peak committed MiB (A / B) | Pages | Final bytes (B) |
|---|---:|---:|---:|---:|
| Invoice 380 compile | 128 / 601 | 21.54 / 21.28 | 7 | 137724 |
| Credit 381 compile | 123 / 118 | 21.20 / 21.36 | 7 | 138373 |
| MARGIN_SCHEME PDF compile | 123 / 118 | 22.26 / 21.61 | 7 | 122399 |
| pikepdf/qpdf package and check both hybrids | 487 / 604 | 40.54 / 40.26 | — | included above |
| veraPDF 1.30.4 profile 3b, all three in one JVM | 5953 / 6383 | 275.33 / 275.20 | 21 | 3 compliant |

Run A used the initial decompressed fonts. Run B rebuilt the assets with the supplied scripts and preserved font timestamps. The first compilation in B exceeded 150 ms. The cause was not isolated. A separate replay from the source set passed all checks with compiler times of 147, 125 and 122 ms and identical final lengths to B. Each row measures a separate process tree. Compiler time excludes the API, queue, preparation, packing and rasterization. No endpoint latency, concurrent capacity or Linux sizing is established. The local harness limits file roots and disables system and embedded font discovery. Network isolation and sandbox escape tests remain release-image work.

A fixed template reads JSON as data. Literal panic and read calls, dollar, at sign, brackets, backslash and a newline survive extraction. Checks cover all counters, repeated table headings, logo soft masks, Noto Sans subsets, row order, totals, BG-3 and margin exclusion. An initial misplaced footer passed veraPDF and failed the text check. Fixed margins restored all counters. Inspect human-approved raster baselines before release.

Both hybrids pass Factur-X XMP, sole attachment, AF identity and Alternative relationship checks. Re-extraction matched the canonical SHA-256 values below, unchanged from the baseline. The generic CII checks remain insufficient for the full FeRD profile.

## Historical Chromium control only

The following measurements and CSS checks predate the renderer decision. They are retained for offline comparison only. No browser fallback or transition deployment is planned.

Derived the invoice and full credit from the actual [branding fixture builder](../../../../apps/core-api/scripts/document-branding-visual-fixtures.ts) and [render test](../../../../apps/core-api/test/invoice-branding-render.e2e-spec.ts). Used `de-standard-tall-logo-ten-pages`, 100 long lines, transparent 120 × 360 PNG, primary and secondary bands, bundled fonts, long seller fields and the credit adapter. Set fixture VAT to 19%, net EUR 10,000, tax EUR 1,900 and gross EUR 11,900, with the original invoice number on the credit. Injected alternating rgba backgrounds, inset shadows and 0.93 opacity. Executed ACP HTML and header/footer helpers with Playwright Core 1.66.1 and Chromium 159 headless shell. Both documents produced **11 pages**. This harness bypassed NestJS and the production storage and dispatch services.

**Transparency coverage confirmed on both outputs.** The ADR-0024 test helper generated a transparent PNG, not a customer logo. Inspection found a 120 × 360 image with a soft mask in each PDF. The injected CSS used opacity 0.93, rgba background alpha 0.12 and an inset box shadow with alpha 0.20. Both files retained graphics-state alpha values 0.93, 0.1216 and 0.20. Recheck these assets in the Linux build.

The untreated invoice failed veraPDF 1.30.4 profile 3b on DeviceRGB, missing document metadata, missing trailer ID and transparency blending (ISO 19005-3 clauses 6.2.4.3, 6.6.2.1, 6.1.3 and 6.2.10). The failure does not establish a general ban on transparency.

1. Generate deterministic CII from the same fixture JSON for 380 and 381. Validate the base EN 16931 syntax. Retain the exact input bytes.
2. With pikepdf 10.18.5 / qpdf, remove stale document info, add an sRGB output intent from Pillow ImageCms, set XML metadata, retain existing embedded fonts and save as PDF 1.7 with trailer ID. Use factur-x 7.10 for the XMP extension schema. Set the associated file in the name tree and catalog AF array with relationship Alternative. No rasterization or Ghostscript.
3. Reopen each output. Assert the sole attachment is `factur-x.xml`, byte-identical to the source. Check namespace, DocumentType INVOICE, DocumentFileName, Version 1.0 and ConformanceLevel EN 16931. XMP Version is the metadata convention used by the library, distinct from the release identifier.
4. Require veraPDF `--flavour 3b` with normal completion and isCompliant=true. Independently compare every source and packaged page using PDFium at 108 dpi and compare extracted text. All 22 RGB rasters and text layers matched. This comparison checks preservation, not complete semantic equivalence between visual fields and XML.

| Artifact | XML bytes | Extracted XML SHA-256 | veraPDF |
|---|---:|---|---|
| Invoice | 114703 | `69ecde7d2cfb16793ec506cac4a588858a63b94e32abe1f418311a2d0c3da09f` | Pass |
| Full credit | 115037 | `311b7ec271e6a666210864ddd838f6668cb1ae45deb9c285fdd07ccfc424701b` | Pass |

| Single local run | Wall time | Peak committed MiB |
|---|---:|---:|
| Node and Chromium, both documents | 2.632 s | 400.68 |
| Python packaging and extraction, both | 1.613 s | 41.96 |
| veraPDF invoice / credit, separate JVMs | 5.185 / 5.372 s | 278.43 / 278.85 |
| Sequential render, XML, pack, validate and compare, both documents | 16.687 s | 337.84 |

Measurements are independent. Do not sum isolated peaks or use the lower sequential result as guaranteed headroom. The harness closes Chromium before packaging. The 16.687 s experiment includes two cold veraPDF runs and pixel comparison for qualification. Neither the JVM nor visual comparison belongs in the production PDF worker. Run veraPDF as a mandatory CI, fixture and release gate. In production verify OutputIntent, PDF/A identification, XMP, AF relationship and the digest of re-extracted XML. The observed Windows peak does not prove a Linux OOM.

## License and asset inventory

**Selected renderer.** Typst 0.15.1 Apache-2.0, Windows x64 executable SHA-256 `081217a463adb006f8894b44227fe4b9c9e91fc85f5463d5948e8370db9bb31e`. All final output intents contain the same 480-byte sRGB v4.2 profile supplied by Typst, embedded copyright field CC0, SHA-256 `c56e1685d888f5edb92fe07f2750f387f8fe8e91b32ff8fb0b56bfbbb9458353`. Preserve this profile through packaging. No GPL or AGPL ICC file. acp-sans-v1 uses only the manifest’s Noto Sans Regular and Bold Latin subsets (OFL-1.1), decompressed with fontTools 4.69.1 MIT and Brotli 1.2.1 MIT. Require Latin Extended coverage and glyph checks across the full corpus before deployment. No Consolas in the Typst results.

Evidence comes from the installed distributions, wheel notices, runtime versions, fixture sources and both final PDF objects. Separate the Python packaging environment from the renderer, benchmark and validator environments. The packaging experiment invoked no AGPL component. Rebuild the inventory from the selected Linux image before release.

| Packaging dependency | Installed version and license |
|---|---|
| CPython, pikepdf, qpdf | CPython 3.13.6 PSF-2.0, pikepdf 10.18.5 MPL-2.0, qpdf 12.4.2 Apache-2.0. The installed wheel's generic third-party table says 12.4.1. The loaded library reports 12.4.2. Resolve that discrepancy in the release SBOM. |
| Windows qpdf dependencies | Wheel notices identify OpenSSL 3.6.0 Apache-2.0, zlib 1.3.1 Zlib, libjpeg-turbo IJG + BSD-3-Clause + Zlib and Visual C++ Runtime 14.x under Microsoft Distributable Code terms. The notice does not pin the Windows JPEG build. |
| pikepdf packaged resources | veraPDF rule data CC-BY-4.0, pdfminer.six encoding table MIT and bundled sRGB.icc Zlib. The latter was not the output intent. |
| Color and XML | Pillow 13.0.0 MIT-CMU, Little CMS 2.19.1 MIT per wheel (runtime reports 2.19), lxml 6.2.1 BSD-3-Clause with ElementTree and PSF notices, libxml2 2.11.9 and libxslt 1.1.45 MIT-style notices including the libxslt attribution clause. |
| Other Pillow wheel notices | Brotli 1.2.0 MIT, FreeType 2.14.3 FTL or GPL-2.0 (use FTL), HarfBuzz 14.5.0 Old MIT, libavif 1.4.2 BSD-2-Clause, libjpeg-turbo 3.2.0 IJG + BSD-3-Clause + Zlib, libpng 1.6.58 libpng-2.0, libwebp 1.6.0 BSD-3-Clause, OpenJPEG 2.5.4 BSD-2-Clause, TIFF 4.7.2 libtiff, liblzma from XZ 5.8.4 0BSD and zlib-ng 2.3.3 Zlib. The fixture uses ImageCms, not all codecs. |
| Metadata and validation helpers | factur-x 7.10 BSD-3-Clause, pypdf 7.4.2 BSD-3-Clause, iso4217 1.16.20260101 public domain, python-stdnum 2.2 LGPL-2.1-or-later, packaging 26.4 Apache-2.0 or BSD-2-Clause. |
| Transitive HTTP libraries | requests 2.34.2 Apache-2.0, certifi 2026.11.20 MPL-2.0, charset-normalizer 3.5.3 MIT, idna 3.22 BSD-3-Clause and urllib3 2.8.1 MIT. The packer reads local data only. |

**Historical Chromium control only — ICC provenance.** The packer called `ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()` through Pillow and [Little CMS](https://github.com/mm2/Little-CMS/blob/master/LICENSE). Both embedded ICC v4.4 streams identify themselves as `sRGB built-in` and carry the literal rights notice `No copyright, use freely`. The library is MIT licensed. No GPL or AGPL ICC file was used. SHA-256 of the extracted output intents:

- Invoice: `c3dd287ef62e72bfc01286d259263b45ab156bbeec4a4bc4cae1d2edd6af26b4`
- Credit: `91c92fe27020892347cae2d459d7924fccc457dc5c624467de47fdce25cc0e69`

The two generated profiles differ at byte level. Pin an approved ICC byte sequence and checksum for production.

**Historical Chromium control only — fonts.** Both outputs embed TrueType subsets of Noto Sans Regular and Bold from @fontsource/noto-sans 5.2.7 under [OFL-1.1](../../../../apps/core-api/src/document-branding/assets/FONT-LICENSE.txt). The [manifest](../../../../apps/core-api/src/document-branding/assets/font-manifest.json) pins Latin and Latin Extended WOFF2 assets. Both outputs also embed Consolas via the VIN's generic monospace CSS. Consolas is proprietary under the Microsoft Windows font terms. [Document embedding and redistribution](https://learn.microsoft.com/en-us/typography/fonts/font-faq) require separate review. Do not ship the Windows font in Linux. Pin an approved open font for this fallback and assert embedded font names on the Linux fixtures.

**Separate tooling.** Node.js 22.18.0 (MIT core plus third-party notices), Chromium 159 (BSD-3-Clause core plus third-party notices), Playwright Core 1.66.1, sharp 0.35.6, reflect-metadata 0.2.2 and rxjs 7.8.2 (Apache-2.0), esbuild 0.28.2, @napi-rs/canvas 1.2.1, @nestjs/common 12.7.6, @sentry/node 11.29.0, decimal.js 10.6.0, i18next 27.2.16 and luxon 3.7.2 (MIT) were installed for fixture generation. The harness used psutil 7.2.2 BSD-3-Clause, pywin32 312 PSF, pypdfium2 5.16.0 Apache-2.0 or BSD-3-Clause with PDFium dependency notices, psycopg and psycopg-binary 3.3.10 LGPL-3.0-only, tzdata 2026.6 Apache-2.0 and PostgreSQL 17.11 PostgreSQL License. jdk4py 21.0.8.2 declares GPLv2 with the bundled JDK's Classpath exception on applicable files. KoSIT Validator 1.6.3 is Apache-2.0. [veraPDF](https://verapdf.org/home/) 1.30.4 is GPL-3.0-or-later or MPL-2.0-or-later. Keep these JVM tools out of the PDF image.

## KoSIT

Validator 1.6.3 standalone, [XRechnung 3.0.2 configuration](https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/tag/v2026-08-31) and [test suite](https://github.com/itplr-kosit/xrechnung-testsuite/releases/tag/v2026-08-31). JVM flags `-XX:ActiveProcessorCount=1 -Xmx224m -XX:+UseSerialGC`. Cold CLI for standard 01.01a CII took 18.253 s and 340.58 MiB. The daemon bound to loopback with one validation thread took 14.224 s to listen. The client and daemon peaked at 370.68 MiB across 110 serial requests. Never start a JVM per issuance.

Each row has 22 submissions, excluding the first two from timing statistics. Median and nearest-rank p95 are descriptive statistics for 20 runs, not production SLOs. Acceptance is the KoSIT assessment. The negative control received HTTP 406 and a reject assessment.

| Input | Bytes | Median ms | p95 ms | Max ms | Result |
|---|---:|---:|---:|---:|---|
| Official 01.01a XRechnung CII | 9793 | 111.9 | 368.5 | 369.4 | Accepted, BR-DE-TMP-32 information |
| Official 03.07a XRechnung CII | 435824 | 308.65 | 460.4 | 524.4 | Accepted, CII-SR-475/476 warnings |
| ACP invoice CII | 114703 | 468.75 | 663.4 | 882.6 | Accepted |
| ACP credit CII | 115037 | 350.25 | 590.4 | 612.5 | Accepted |
| ACP invoice, first H87 changed to XXX | 114703 | 345.45 | 566.3 | 571.4 | Rejected, BR-CL-23 |

The ACP XML selected the generic EN 16931 CII scenario. The Python package includes 1.09 schemas. Neither result proves the pinned [FeRD 2.6 / Factur-X 1.10](https://www.ferd-net.de/publikationen-produkte/publikationen/detailseite/zugferd-26-deutsch) package or ACP-generated BR-DE invoices. The official download requires interactive terms and CAPTCHA. Obtain the approved package, pin checksums and run its XSD, Schematron and XMP fixtures before enabling this profile.

## Non-reserving PostgreSQL preview

Inspected [RE](../../../../apps/core-api/src/sales/helpers/invoice-number.helpers.ts) and [CN](../../../../apps/core-api/src/credit-notes/credit-note-number.helpers.ts). PostgreSQL 17.11, isolated local cluster, two connections, synthetic tables with matching unique keys. No Prisma, production tables, network latency or legal entity settings mirror in this microbenchmark. Preview was a read-only indexed SELECT of current + 1, default 1 for an absent counter. The writer used INSERT ON CONFLICT increment RETURNING. Each case measured 500 reads in a read-only transaction. Times include the Python round trip.

| Series | Vienna year boundary | Candidate after boundary | Median / p95 ms |
|---|---|---|---|
| RE with {YYYY} | 2026 → 2027 | 1 | 0.057 / 0.265 |
| RE fixed prefix | 0 → 0 | 2 | 0.081 / 0.262 |
| CN | 2026 → 2027 | 1 | 0.051 / 0.217 |

Instants were 2026-12-31 22:59:59Z and 23:00:00Z. The first allocation was seeded at 1. A second session's uncommitted allocation did not reserve the reader's preview. Rollback preserved the candidate. A committed allocation made it stale by exactly one. This proves the need to compare under serialization, not the correctness of a future application lock. Do not reuse the settings initializer or the existing write helpers for preview. They can mutate rows.

## Release blockers

G1 requires actual Linux Cloud Run runs at concurrency one and higher on the 512 MiB Typst worker, synchronous renders in `core-api` and a separate warm 1 GiB KoSIT service with production minimum one instance. G2 requires the complete pinned FeRD 2.6 / Factur-X 1.10 Schematron bundle. G3 requires human layout and seller-specific tax-adviser acceptance. Measure cold and warm starts, queue wait, cgroup peak, memory pressure, timeouts and lock duration under collisions. Include year rollover, simultaneous creation of a missing series, stale profile revisions and retry exhaustion. Validate signed-off profile packages and actual production XML against the rendered document. No production activation follows from this spike.
