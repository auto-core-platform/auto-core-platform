# Cloud Scheduler HTTP cron (AUT-825, AUT-715)

core-api runs its scheduled jobs through Cloud Scheduler when `SCHEDULER_MODE=http`.
Each job in `CORE_API_CRON_JOB_NAMES` has one `google_cloud_scheduler_job` in
`infra/cron_scheduler.tf`; a unit test (`cron-terraform-drift.spec.ts`) fails CI if the two lists differ.

## How it works

- Scheduler job `<service_name>-cron-<jobName>` sends `POST <core-api URL>/api/internal/cron/<jobName>` with an OIDC token.
- Audience is the core-api run.app URL (`CRON_OIDC_AUDIENCE`); the token must come from the invoker
  SA (`CRON_INVOKER_SA_EMAIL`, `<service_name>-cron@<project>.iam.gserviceaccount.com`). Missing or unverifiable token: 401; wrong audience, wrong service account or unverified e-mail: 403. Unknown job: 404.
  Mode other than `http`: 404.
- Invoker SA has `roles/run.invoker` on core-api only. The Cloud Scheduler service agent has
  `roles/iam.serviceAccountTokenCreator` on the invoker SA.
- Overlapping or retried invocations are serialized by the per-job advisory lock (AUT-611); a held lock returns `skipped`.
- `hr-shift-close` and `mechanic-shift-close` run at 23:59 `Europe/Vienna`; other jobs use UTC like the in-process crons.
- Recovery jobs use `var.cron_recovery_schedule` (default every minute); relax it on cost-constrained environments.

## Rollout checklist

1. `terraform plan`: 20 scheduler jobs, invoker SA, IAM bindings.
2. Set `SCHEDULER_MODE=http`, `CRON_OIDC_AUDIENCE`, `CRON_INVOKER_SA_EMAIL` on the core-api deploy (cloudbuild change needs Infra OK). `cloudbuild.staging.yaml` sets none of these today, so staging needs that change too. QA (`auto-core-platform-vande`) is already in `http` mode via `cloudbuild.yaml` with hand-created jobs; Infra must confirm QA also has jobs for every registry entry (e.g. `customer-note-retention-purge`, `inventory-price-ops-job`, `workshop-command-session-purge`).
3. Set `cron_scheduler_enabled = true` only after step 2 is deployed (jobs are created paused by default; otherwise they get 404).
4. Keep the worker service at `SCHEDULER_MODE=off`.
5. Verify: each job's last run is visible in Cloud Scheduler / logs within one period and returns 200.

Note: `attempt_deadline` is 180s; a longer run is logged as failed and its retry returns `skipped` (advisory lock), so read both log lines together.
