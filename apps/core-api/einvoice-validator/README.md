# E-invoice validator (AUT-4290)

Private KoSIT service behind the outbound e-invoice preflight (ADR-0054 §6, AUT-4295) and the check of
received supplier e-invoices (ADR-0054 §8, AUT-4301). core-api contracts: `src/finance/einvoice/`.

## Pinned rules

| Bundle | Profile | Source |
| --- | --- | --- |
| `bundles/facturx-en16931-1.10.0` | `ZUGFERD_EN16931` 2.6 | Factur-X 1.10.0 EN16931 XSD, Schematron XSLT and code list (FeRD/FNFE-MPE), taken unchanged from [`org.mustangproject:validator:2.27.0`](https://repo1.maven.org/maven2/org/mustangproject/validator/2.27.0/) (jar SHA-256 `98207ef3160cef02e73b3b2ab0288872266c60321c6f0ed9d6ea9dfebf95da23`, Apache-2.0) |
| `bundles/xrechnung-cii-3.0.2` | `XRECHNUNG_CII_3_0` 3.0.2 | [KoSIT configuration 2026-08-31](https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/tag/v2026-08-31) (zip SHA-256 `2530cd107c414511c5d0462ec10f886910395abfca820db82e83d70bf01221a8`, Apache-2.0; CEN EN 16931 artefacts EUPL-1.2), CII files and CII scenario only |
| `bundles/xrechnung-ubl-3.0.2` | `XRECHNUNG_UBL_3_0` 3.0.2, inbound only | The same KoSIT configuration 2026-08-31 (same zip and licences; UBL 2.1 schemas OASIS), only the UBL files and the two standard XRechnung scenarios for UBL Invoice and UBL CreditNote |

`scenarios.xml`, `bundle.properties` and the synthetic `probe.xml` are ours. The XRechnung scenarios are
KoSIT's scenarios verbatim, including their severity overrides. Received files use the same bundles;
the UBL extension and CVD scenarios are not included, so such files answer `NO_SCENARIO`.

`manifest.sha256` lists every file. Its own SHA-256 is pinned in `einvoice-profile.registry.ts`. A
missing package, a changed or unlisted file, or an unknown profile version fails closed. To change
a rule, add a new bundle version, regenerate the manifest and update the registry. The digests cover
the committed bytes (LF), so do not run this on a checkout with converted line endings:

```sh
find . -type f ! -name manifest.sha256 | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum > manifest.sha256
```

## Contract

`POST /validate?profileCode=…&profileVersion=…`, body = CII or UBL XML as the profile requires, header `X-Content-Sha256`.
Answers `decision`, `xmlSha256`, `profileCode`, `profileVersion`, `validatorVersion`,
`bundleVersion`, `bundleSha256`, `reportSha256` and `findings` (rule ID and severity only; failed asserts and successful reports, at the severity the scenario assigns).
An exceeded `VALIDATION_TIMEOUT_MS` answers 503 and exits so Cloud Run replaces the instance.
The service listens only after every bundle passed its probe (`GET /health`).

## Tests

`npm run test -w core-api -- finance/einvoice` needs Java 17+ and curl. The validator jar 1.6.3 is
fetched once from Maven Central and checked by SHA-256; validation itself is offline.

CI (`build.yaml`) caches the JAR for the specs and the image build; the SHA-256 is checked in both cases. Maven Central is
needed only while a cache is cold: on the first run, after a new JAR version or base image digest, or after GitHub evicted it. The `einvoice-validator-image` job builds this image and waits for `GET /health`. It runs when this
directory changes and in every merge queue run.

## Deployment (manual, not part of the release pipeline)

1. `docker build -t <image> apps/core-api/einvoice-validator` and push it.
2. Apply `infra/einvoice-validator` with the dedicated core-api service account.
3. Before core-api can call it, give core-api VPC egress (internal ingress only).
4. Production activation needs gate G1: record cold start, warm p95 within 3 s, memory peak and the
   IAM boundary on Linux Cloud Run.
