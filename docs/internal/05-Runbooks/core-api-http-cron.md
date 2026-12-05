# Core-API HTTP Cron (Cloud Scheduler)

QA core-api runs cron through Cloud Scheduler (`SCHEDULER_MODE=http`, AUT-715, AUT-825). Each job in `apps/core-api/src/scheduler/core-api-cron-job-names.ts` is one Scheduler job `cron-<jobName>` in `europe-west3` that calls `POST /api/internal/cron/<jobName>` with an OIDC token of the `cron-invoker` service account. Time zone is `Europe/Vienna`.

> No production change without Dejan's approval. Creating, editing or deleting Scheduler jobs is an Infra action; this repo only documents them.

## Jobs

Source: `CORE_API_CRON_SCHEDULER_SCHEDULES` in `apps/core-api/src/scheduler/core-api-cron-scheduler-jobs.ts` (kept in sync with the registry by a unit test). The eight former every-minute recovery jobs run every 20 minutes on QA.

| Scheduler job | Schedule | Time zone |
| --- | --- | --- |
| `cron-autoscout24-dms-deactivation-retry` | `*/20 * * * *` | Europe/Vienna |
| `cron-customer-consent-proof-purge` | `23 3 * * *` | Europe/Vienna |
| `cron-customer-note-retention-purge` | `29 3 * * *` | Europe/Vienna |
| `cron-document-branding-extraction-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-document-branding-upload-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-domain-event-consumer-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-hr-shift-close` | `59 23 * * *` | Europe/Vienna |
| `cron-import-job-row-purge` | `31 3 * * *` | Europe/Vienna |
| `cron-import-job-upload-purge` | `47 3 * * *` | Europe/Vienna |
| `cron-import-job-worker-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-inventory-price-ops-job` | `0 * * * *` | Europe/Vienna |
| `cron-landing-demo-access-cleanup` | `0 3 * * *` | Europe/Vienna |
| `cron-mechanic-shift-close` | `59 23 * * *` | Europe/Vienna |
| `cron-notification-outbox-recovery` | `*/20 * * * *` | Europe/Vienna |
| `cron-notification-outbox-body-purge` | `17 3 * * *` | Europe/Vienna |
| `cron-push-device-cleanup` | `37 3 * * *` | Europe/Vienna |
| `cron-registration-intake-byte-purge` | `*/20 * * * *` | Europe/Vienna |
| `cron-registration-intake-expiry` | `0 * * * *` | Europe/Vienna |
| `cron-workshop-check-in-orphan-upload-cleanup` | `*/20 * * * *` | Europe/Vienna |
| `cron-workshop-command-session-purge` | `0 * * * *` | Europe/Vienna |

The registry holds 20 names, but QA runs only 18 Scheduler jobs. **Open:** Infra still has to name the two registry jobs that are not scheduled on QA. Until then every row above is listed as scheduled. Once Infra confirms, set those two entries to `null` in `CORE_API_CRON_SCHEDULER_SCHEDULES` (the guard accepts `null` for "deliberately not scheduled"), and mark them "not scheduled on QA" in the table.

## Add a Scheduler job for a new registry job

1. Add the name to `core-api-cron-job-names.ts` and the runner to `core-api-cron-job-registry.ts`.
2. Add the schedule to `CORE_API_CRON_SCHEDULER_SCHEDULES` (`core-api-cron-scheduler-jobs.ts`). `core-api-cron-scheduler-jobs.spec.ts` fails until you do (drift guard).
3. Add the row to the table above.
4. Ask Infra to create the Scheduler job after merge (same name `cron-<jobName>`, schedule, `Europe/Vienna`, target `<core-api URL>/api/internal/cron/<jobName>`, OIDC service account `cron-invoker`, audience = core-api URL).
5. Release checklist: when the release diff touches `core-api-cron-job-names.ts` or `core-api-cron-scheduler-jobs.ts`, confirm every row above that is scheduled on QA exists as a Scheduler job (see [release.md](./release.md)).

## Roll back to in-process mode

1. In `cloudbuild.yaml` set `_SCHEDULER_MODE: in-process` (any `cloudbuild*.yaml` change needs Infra's OK) or override the substitution on the trigger, then redeploy core-api.
2. Pause (do not delete) the `cron-*` Scheduler jobs so nothing calls the internal endpoint twice. Jobs are guarded by an advisory lock, but pausing keeps the load predictable.
3. Check in the logs that the in-process crons fire again.

Time zone: the in-process `@Cron` decorators set no `timeZone`, so they run in container time (UTC on Cloud Run), while the Scheduler jobs run in `Europe/Vienna`. Daily jobs such as `hr-shift-close` (`59 23 * * *`) therefore fire at a different absolute time after a rollback.

To go back to HTTP mode, set `_SCHEDULER_MODE: http` and resume the Scheduler jobs.
