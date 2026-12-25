---
title: "AUT-306 · Typst 0.15.1 qualification harness"
date: "2026-12-23"
module: "Finance"
status: reference
tags: [finance, spike, pdf]
---

# AUT-306 · Typst 0.15.1 qualification harness

Local Windows x64 experiment, synthetic German fixtures only. Copy these source files to a fresh `.spike/standard-v1` under the repository root. Run only there. Do not copy outputs into source control. The local evidence ZIP additionally includes PDFs, page previews, XML and the veraPDF report. No production authorization or production sandbox is implied.

1. Prepare CPython 3.13.6 with the pinned test dependencies in requirements.txt, Node 22 with sharp 0.35.6 (`npm install --workspaces=false --no-save sharp@0.35.6`) and Java 21.0.8. Use a disposable environment. Do not run optimized Python or disable assertions.
2. Fetch [Typst for Windows x64](https://github.com/typst/typst/releases/download/v0.15.1/typst-x86_64-pc-windows-msvc.zip) (SHA-256 `19ce3551153c2fe7ee9fa2f95208310c8f4d3209fedb699e0333faf8913f6736`) and [veraPDF Greenfield installer](https://software.verapdf.org/releases/verapdf-gf-installer.zip) (1.30.4, SHA-256 `04415ef3f149526a3048b9889723e81320ddf013bd891bcc7f0f297f3eadcc23`). Verify before extracting. Reject changed rolling downloads. Install only the CLI. The runner additionally verifies executable and JAR digests.
3. In PowerShell 7 run `node logo.mjs`, then `python fonts.py`. These generate the synthetic transparent logo and decompress the manifest-pinned Latin fonts. Set absolute paths for the four arguments below.

```powershell
./run.ps1 -Typst $typstExe -Python $pythonExe -Java $javaExe -VeraJar $cliJar
```

The two compact snapshots come from the ACP de-standard-tall-logo-ten-pages fixture and its credit adapter with 19% tax. prepare.py expands each sample into 100 rows, adds literal print-only hostile notes and derives a gross-only margin case. No user text enters template source. cii.py emits the same generic CII control as the earlier experiment. Its invalid unit control is for separate KoSIT testing. Never use this minimal serializer for production. The fixed template targets these three cases only.

The runner uses Windows Job Objects (one logical CPU, 512 MiB) and limits compilation to 15 seconds. The private root is restricted per case. This local script does not enforce OS-level network denial. Run on a disconnected machine to test offline. The production security and Linux qualification requirements are in ADR-0055.

Require three compliant veraPDF reports, exact XML extraction and passing verify.py checks. Compare rendered first and last pages alongside the extracted text. File lengths may vary across runs. See the [spike report](../structured-e-invoicing-spike.md) for results, licenses and limits.
