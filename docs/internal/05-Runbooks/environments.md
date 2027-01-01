# Staging and Production Environments

This runbook is the environment contract for Cloud Build, Cloud Run, Neon,
Firebase, and Google Secret Manager (GSM). The GCP project split is deliberate:
Cloud Run and backend GSM are in `auto-core-platform`; Firebase Auth and
Hosting are in `auto-core-platform-vande`.

At the time of writing, UAT is the only live environment; the tag-triggered
pipeline is therefore a release/UAT pipeline and is not called production.

## Environment matrix

| Environment | Git ref | Cloud Build trigger | Cloud Run service | Neon branch / database | Firebase Hosting site | Database GSM secret |
|---|---|---|---|---|---|---|
| Staging/UAT | `main` | Not enabled until the production cutover; then create a push trigger for `cloudbuild.staging.yaml` | `core-api-staging` | UAT branch / UAT database; the actual Neon names remain in the GSM URL | Hosting preview channel on `auto-core-platform-vande` until a dedicated site is provisioned | `DATABASE_URL_UAT`; current pooled secret is `acp-core-api-database-url-pooled` |
| Production | `^v.*$` | Existing tag trigger is currently UAT/live; switch it to production only after the operator steps below (follow [release.md](./release.md) before tagging) | `core-api` | Production branch / production database; operator must provision these separately from UAT | `auto-core-platform-vande` | `DATABASE_URL_PROD`; pooled URL `acp-core-api-database-url-pooled-prod` |

Neon branch and database names are intentionally not hard-coded in this
repository: their connection URLs are secret values. The names in the table
describe the required separation, not resources created by this change.

Firebase Hosting remains a single known site for now (`auto-core-platform-vande`).
There is **no separate staging Hosting site**—a preview channel is not a second
site and does not change the cross-project Hosting-to-Cloud Run rewrite
limitation documented in the root README.

**SPA routing vs static files:** `firebase.json` rewrites only path segments
without a file extension to `/index.html` (including trailing-slash client routes
such as `/dashboard/`), and never rewrites under `/assets/**`. Missing hashed
chunks under `/assets/` therefore return **404** instead of the HTML shell
(verify with `firebase emulators:start --only hosting` and
`tools/verify-firebase-hosting-spa.sh`). The build also emits `/version.json`
(from `VITE_APP_VERSION`, `Cache-Control: no-cache`) so long-lived tabs can
show a non-blocking reload banner when a new tag is deployed.

**Content Security Policy (AUT-4951):** `firebase.json` sends
`Content-Security-Policy-Report-Only` for every path. It blocks nothing and has
no report destination: violations only show in the browser console. Do not add a
destination without an owner decision, because the page URL of a public link can
contain its token. `apps/core-web/scripts/hosting-csp.test.ts` keeps the policy
in step with the inline scripts and with `cloudbuild.yaml`. Where the sources
come from:

| Source | Needed for |
|---|---|
| two `sha256-...` hashes | inline scripts in `index.html` (theme) and `offline.html` (language) |
| `'wasm-unsafe-eval'` | fallback decoder of the label scanner (`features/tyre-qr`) |
| `'unsafe-inline'` for styles | print styles and UI libraries that add `<style>` elements |
| `apis.google.com`, `auto-core-platform-vande.firebaseapp.com` | script and hidden frame of the Google sign-in |
| `identitytoolkit`, `securetoken.googleapis.com` | Firebase Auth |
| `firebaseinstallations`, `fcmregistrations.googleapis.com` | web push registration |
| `core-api-...run.app` (`https` and `wss`) | `_VITE_SOCKET_BASE_URL`: realtime and search stream |
| `storage.googleapis.com` | direct uploads of imports and workshop photos |
| `*.ingest.sentry.io`, `*.ingest.de.sentry.io`, `*.ingest.us.sentry.io` | Sentry; the region is part of the secret DSN |
| `https:` for images | brand logos with a free URL, signed photo links |
| `blob:` for frames, images and workers | PDF views, photo previews, Sentry Replay worker |

**Pre-deploy chunk manifest check (AUT-347):** Firebase Hosting releases are
**atomic** — once `deploy-firebase-hosting` finishes, the new `index.html` and
hashed assets are live. A post-deploy smoke cannot abort or roll back traffic,
and stale-tab lazy chunk failures (see AUT-308 and AUT-292) must be caught
**before** deploy. Vite therefore emits `build.manifest: true` into
`apps/core-web/dist/.vite/manifest.json`. After every `core-web` production
build, Cloud Build and PR CI run `tools/verify-build-chunks.mjs`, which
asserts that every dynamic-import chunk in the manifest exists under `dist/`,
that `index.html` only references existing entry/modulepreload/stylesheet
assets, and that referenced JS/CSS files are non-empty. Failures list missing
paths and fail the build step (runtime is well under 30 seconds).

Local verification:

```bash
npm run build --workspace=core-web
npm run build:verify-chunks
npm run build:verify-chunks:test
```

The unit tests include a deliberately broken fixture; `node tools/verify-build-chunks.mjs --dist tools/verify-build-chunks-fixtures/missing-chunk` must exit non-zero.

Optional **report-only** post-deploy fetch (does not abort deploy):
`HOSTING_BASE_URL=https://auto-core-platform-vande.web.app node tools/verify-deployed-chunks.mjs`.

The staging template intentionally disables Cloud Tasks and Redis realtime and
scales from zero to two instances. It is a low-cost deployment/schema
validation target, not the environment for realtime acceptance testing.

## Deployment ownership

`cloudbuild.yaml` remains the canonical release deployment source for the
current `core-api` service. It builds and deploys images, the PDF worker, and
the frontend, and currently applies the UAT/live settings from its
substitutions. The steps run in this order: both images, web app build with the
chunk check, `migrate-db`, PDF worker, `core-api`, Firebase Hosting. So a broken
image or web build stops the release before the database changes. `migrate-db`
uses the packages that `build-frontend` installed in `/workspace`. The
`_DATABASE_SECRET: DATABASE_URL_UAT` declaration of the pipeline is intentional
and explicit; it must not be described as a production database.

`infra/` is the checked-in Terraform recovery/reference definition for the
Cloud Run `core-api` service. It captures the service settings
passed by `gcloud run deploy`: 1 CPU, 2 GiB, concurrency 40, five maximum
instances, public invocation, runtime environment variables, and GSM secret
references. The variable defaults and the tfvars examples both set zero minimum
instances and CPU throttling. Change
the memory in `cloudbuild.yaml`, `cloudbuild.staging.yaml` and
`infra/main.tf` together. Use the environment
tfvars examples to diff or recreate a service without console clickops.

**Startup probe (core-api):** `core-api` needs on the order of 20 seconds to
become ready on a cold start. Cloud Build and `infra/main.tf` pin the same HTTP
startup probe on `GET /api/health:8080`:

| Setting | Value | Notes |
|---|---|---|
| `initialDelaySeconds` | 0 | Probe from the start of the container |
| `timeoutSeconds` | 2 | Per-probe HTTP timeout |
| `periodSeconds` | 2 | Interval between probes; traffic starts at most about 2s after the API is ready |
| `failureThreshold` | 60 | Up to 120s of failed probes before shutdown |

The canonical values live in `CORE_API_STARTUP_PROBE` in
`apps/core-api/scripts/check-cloudrun-env-contract.ts`; CI asserts
`cloudbuild.yaml`, `cloudbuild.staging.yaml`, and Terraform stay aligned.

**CPU boost (core-api):** both Cloud Build files pass `--cpu-boost` and
`infra/main.tf` sets `startup_cpu_boost = true`, so the container gets extra CPU
while it starts. It is set explicitly because `gcloud run deploy` enables it by
default only for new services. The `listeningMs` field of the `runtime_start`
log line shows the effect.

**Node compile cache (core-api and PDF worker, AUT-4955):** both images contain
compiled code in `/opt/node-compile-cache` (`NODE_COMPILE_CACHE`), written while
the image is built (`apps/core-api/scripts/image-compile-cache.mjs`). Node
selects it by Node version, V8 flags, user id and file path. Starting the
container with other Node flags or another user still works, but without the
cache. `modulesLoadedMs` of the `runtime_start` log line shows the effect.

For branded invoice issuance, **Cloud Build remains the deploy-time source of
truth** for `INVOICE_BRANDING_WRITER_ENABLED` on the services it deploys. The
tfvars examples set `invoice_branding_writer_enabled = true` so Terraform
plans match the enabled writer gate; CI also asserts the Cloud Build value is
the literal string `true` via `check-cloudrun-env-contract.ts`.

```bash
terraform -chdir=infra init -backend=false
terraform -chdir=infra plan \
  -var-file=environments/staging.tfvars.example
```

The Terraform resource does not own the container image lifecycle. If an
operator applies it, the image must be supplied explicitly and Cloud Build
continues to own subsequent image releases. Before making Terraform the
authoritative service-config writer, import the live service and remove
duplicated service-setting flags from the deployment pipeline in a separate
change.

Terraform state backend configuration is intentionally not committed. Before
using Terraform for ongoing applies, an operator must choose a locked-down GCS
state bucket in `auto-core-platform`, configure state locking/retention, and
review IAM for the deployment identity.

## Operator steps for a production split

1. Create `DATABASE_URL_PROD` in GSM in `auto-core-platform`, containing the
   production Neon direct connection URL. Do not copy the UAT value.
2. Create `acp-core-api-database-url-pooled-prod` with the production pooled
   Neon URL. Keep the direct URL for migrations and the pooled URL for runtime
   connections.
3. Grant the Cloud Run runtime service account
   `roles/secretmanager.secretAccessor` on both production database secrets and
   on the other runtime secrets referenced by `infra/main.tf`.
4. Confirm the production Neon branch/database, run the migration baseline
   procedure if required, and verify the pooled host and SQL settings.
5. Update the tag trigger substitution from `DATABASE_URL_UAT` to
   `DATABASE_URL_PROD` only after steps 1 through 4. Keep the UAT substitution
   for the staging/UAT trigger.
6. Only after step 5, create a staging Cloud Build trigger for pushes to
   `main`, using `cloudbuild.staging.yaml`, `core-api-staging`, and the UAT
   secret names. Creating this trigger earlier would migrate the live UAT
   database from `main` before the tagged service is updated.
7. If a separate staging Hosting site is later created, update the matrix,
   `firebase.json`, and the relevant Cloud Build substitutions together.

Never commit secret values, generated `.env` files, or Terraform state.
