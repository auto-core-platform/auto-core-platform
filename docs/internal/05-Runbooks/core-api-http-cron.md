# Core-API HTTP Cron (Cloud Scheduler)

QA core-api runs cron through Cloud Scheduler (`SCHEDULER_MODE=http`, AUT-715, AUT-825). Each job in `apps/core-api/src/scheduler/core-api-cron-job-names.ts` is one Scheduler job `cron-<jobName>` in `europe-west3` that calls `POST /api/internal/cron/<jobName>` with an OIDC token of the `cron-invoker` service account. Time zone is `Europe/Vienna`.

> No production change without Dejan's approval. Creating, editing or deleting Scheduler jobs is an Infra action; this repo only documents them.

## Jobs

Source: `CORE_API_CRON_SCHEDULER_SCHEDULES` in `apps/core-api/src/scheduler/core-api-cron-scheduler-jobs.ts` (kept in sync with the registry by a unit test). The eight former every-minute recovery jobs run every 20 minutes on QA.

| Scheduler job | Schedule | Time zone |
| --- | --- | --- |
| `cron-autoscout24-dms-deactivation-retry` | `*/20 * * * *` | Europe/Vienna |
| `cron-cash-register-duties` | `17 * * * *` | Europe/Vienna (not yet created on QA, added with AUT-4500) |
| `cron-autosign-signature-sync` | `*/2 * * * *` | Europe/Vienna (not yet created on QA, added with AUT-2730) |
| `cron-customer-consent-proof-purge` | `23 3 * * *` | Europe/Vienna |
| `cron-customer-note-retention-purge` | `29 3 * * *` | Europe/Vienna (not yet created on QA, added after 2026-11-02) |
| `cron-document-branding-extraction-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-document-branding-upload-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-domain-event-consumer-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-e-invoice-publication` | `*/20 * * * *` | Europe/Vienna (not yet created on QA, added with AUT-4299) |
| `cron-hr-shift-close` | `0 * * * *` | Europe/Vienna |
| `cron-import-job-row-purge` | `31 3 * * *` | Europe/Vienna |
| `cron-import-job-upload-purge` | `47 3 * * *` | Europe/Vienna |
| `cron-import-job-worker-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-inventory-price-ops-job` | `0 * * * *` | Europe/Vienna (not yet created on QA, added after 2026-11-02) |
| `cron-landing-demo-access-cleanup` | `0 3 * * *` | Europe/Vienna |
| `cron-mechanic-shift-close` | `0 * * * *` | Europe/Vienna |
| `cron-notification-outbox-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-notification-outbox-body-purge` | `17 3 * * *` | Europe/Vienna |
| `cron-push-device-cleanup` | `37 3 * * *` | Europe/Vienna |
| `cron-registration-intake-byte-purge` | `*/20 * * * *` | Europe/Vienna |
| `cron-online-booking-request-expiry` | `*/5 * * * *` | Europe/Vienna |
| `cron-online-booking-request-retention` (not yet created on QA) | `13 4 * * *` | Europe/Vienna |
| `cron-registration-intake-expiry` | `0 * * * *` | Europe/Vienna |
| `cron-cash-movement-recovery` | `* * * * *` | Europe/Vienna |
| `cron-webhook-delivery-runner` | `* * * * *` | Europe/Vienna |
| `cron-workshop-check-in-orphan-upload-cleanup` | `*/20 * * * *` | Europe/Vienna |
| `cron-workshop-command-session-purge` | `0 * * * *` | Europe/Vienna |
| `cron-autosign-signature-reconcile` | `7 * * * *` | Europe/Vienna (not yet created on QA) |
| `cron-autosign-evidence-purge` | `41 3 * * *` | Europe/Vienna (not yet created on QA) |

The registry holds 28 names; QA runs 18 Scheduler jobs. The rows marked "not yet created on QA" were added to the registry after QA moved to Cloud Scheduler on 2026-11-02 (`inventory-price-ops-job` in AUT-931, `customer-note-retention-purge` in AUT-1040, `autosign-signature-sync` in AUT-2730, `autosign-signature-reconcile` in AUT-2731, `autosign-evidence-purge` in AUT-2738, `online-booking-request-retention` in AUT-3782, `e-invoice-publication` in AUT-4299, `cash-register-duties` in AUT-4500). They are listed in `CORE_API_CRON_SCHEDULER_PENDING_ON_QA`; their schedules are the intended ones, not live ones.

**Action for Infra:** create `cron-cash-register-duties` (`17 * * * *`), `cron-inventory-price-ops-job` (`0 * * * *`) `cron-customer-note-retention-purge` (`29 3 * * *`) and `cron-autosign-signature-sync` (`*/2 * * * *`) `cron-autosign-signature-reconcile` (`7 * * * *`) and `cron-autosign-evidence-purge` (`41 3 * * *`) and `cron-online-booking-request-retention` (`13 4 * * *`) and `cron-e-invoice-publication` (`*/20 * * * *`), or confirm in the PR that they are intentionally excluded (then set the entry to `null`). After creation, remove the job from `CORE_API_CRON_SCHEDULER_PENDING_ON_QA` and the "not yet created" mark.

## Add a Scheduler job for a new registry job

1. Add the name to `core-api-cron-job-names.ts` and the runner to `core-api-cron-job-registry.ts`.
2. Add the schedule to `CORE_API_CRON_SCHEDULER_SCHEDULES` (`core-api-cron-scheduler-jobs.ts`). `core-api-cron-scheduler-jobs.spec.ts` fails until you do (drift guard).
3. Add the row to the table above.
4. Ask Infra to create the Scheduler job after merge (same name `cron-<jobName>`, schedule, `Europe/Vienna`, target `<core-api URL>/api/internal/cron/<jobName>`, OIDC service account `cron-invoker`, audience = core-api URL).
5. Release checklist: when the release diff touches `core-api-cron-job-names.ts` or `core-api-cron-scheduler-jobs.ts`, confirm every row above that is not marked "not yet created" exists as a Scheduler job (see [release.md](./release.md)).

## Roll back to in-process mode

1. In `cloudbuild.yaml` set `_SCHEDULER_MODE: in-process` (any `cloudbuild*.yaml` change needs Infra's OK) or override the substitution on the trigger, then redeploy core-api.
2. Pause (do not delete) the `cron-*` Scheduler jobs so nothing calls the internal endpoint twice. Jobs are guarded by an advisory lock, but pausing keeps the load predictable.
3. Check in the logs that the in-process crons fire again.

Time zone: the in-process `@Cron` decorators set no `timeZone` (except `hr-shift-close` and `mechanic-shift-close`, which use `Europe/Vienna`), so the others run in container time (UTC on Cloud Run), while the Scheduler jobs run in `Europe/Vienna`. Daily jobs such as `customer-consent-proof-purge` (`23 3 * * *`) therefore fire at a different absolute time after a rollback.

To go back to HTTP mode, set `_SCHEDULER_MODE: http` and resume the Scheduler jobs.

## autosign-signature-sync (AUT-2730, ADR-0049 §5.2)

Polls every enabled, unpaused, non-retired autosign connection (`GET /api/signature-folder-infos?acknowledgement-pending=true`) and applies each folder once. Runs every 2 minutes under `withCronJobLock('autosign-signature-sync')`, once per tenant (`runForEachTenant`). No public endpoint, no `SystemPrismaService` allowlist entry.

- **Per run:** at most 50 folders per connection. The rest is the backlog: the log line `autosign sync: pending_backlog=<n> processed=<n> {...}` carries it; after acknowledgement the pending list shrinks. `autosign_connections.last_sync_at` and `last_sync_outcome` (`OK` or `ERROR:<error name>`) show the last run per connection.
- **Acknowledgement:** `Pending` is never acknowledged. Foreign folders get `Ignored`; a folder of another connection of the same tenant is skipped. A failed download or commit is acknowledged `RecoverableError`, so the folder stays pending and the next run retries. `Error` is only sent for an integrity alert (`integrity_alert_at` set, event `INTEGRITY_ALERT`).
- **Stuck dispatch:** the same run re-enqueues `PREPARING` requests whose `signature-dispatch` Cloud Task was lost or never queued (`next_dispatch_at` older than 2 minutes). Cloud Tasks off (`CLOUD_TASKS_ENABLED`, `CLOUD_TASKS_TARGET_BASE_URL` unset): requests stay `PREPARING` until it is on.
- **`signature-dispatch` worker:** `POST /api/signature/requests/:id/dispatch/worker` on core-api (`CLOUD_TASKS_TARGET_BASE_URL`), guarded by `x-cloud-tasks-secret` and an HMAC-signed payload. Backoff 30 s → 10 min; after 24 h or 8 attempts the request becomes `FAILED` (`PROVIDER_UNAVAILABLE`). A retry of an unknown outcome reads the folder first and never sends a second `PUT` while it exists.
- **Evidence:** `signatures/<tenantId>/<requestId>/signed.pdf` and `evidence.json`, create-only. A retry adopts the objects an earlier attempt wrote.
## autosign health, reconcile and failed requests (AUT-2731, ADR-0049 §5.4/5.5/8.1)

- **Reconcile** (`autosign-signature-reconcile`, hourly `7 * * * *`, under `withCronJobLock`): reads `GET signature-folder-info/{id}` for requests in `PREPARING`/`SENT`/`PARTIALLY_SIGNED` whose `last_observed_at` is empty or older than 30 min (max 200 per connection) and processes them like a poll entry. `Pending` is never acknowledged. It retries incomplete evidence downloads and checks the pinned version. A subject handler may implement `afterRefresh` to cancel a still-open request.
- **Manual refresh:** `POST /api/signature-requests/:id/refresh`, at most once per 30 s per request (`429 SIGNATURE_REFRESH_THROTTLED`). A paused connection answers `409 AUTOSIGN_CONNECTION_PAUSED`.
- **Pause:** 3 consecutive sync failures or any 401/403 set `paused_at`/`paused_reason` (`SYNC_FAILURES` or `UNAUTHORIZED`). OWNER/ADMIN get a web push (ADR-0033, `PUSH_ENABLED`) (`AUTOSIGN_CONNECTION_PAUSED`); Sentry alert `CONNECTION_PAUSED`.
- **Health probe:** `GET /api/clients` at 5, 15, 30 min, then hourly (`next_probe_at`, run by the sync job). On 200 `paused_at` is cleared, audited and notified (`AUTOSIGN_CONNECTION_RESUMED`). "Verbindung testen" and "Schlüssel ersetzen" probe at once. Stuck paused: check the key in Settings → autosign, then "Verbindung testen".
- **Failed requests:** `GET /api/settings/integrations/autosign/connections/:id/failed-requests`; "Erneut versuchen" creates a new request (`replaces_request_id`), the old one stays `FAILED`.
- **Metrics** (log lines `autosign_metric`, per connection id, no PII): `sync_duration`, `pending_backlog`, `signed_applied`, `late_signatures`, `integrity_alerts`, `dispatch_failures` (by code). Sentry alerts: integrity alert, `PROVIDER_REJECTED` (1003/1004), paused connection.
