# Runbook: Recovery rehearsal, rollback and alerts (AUT-4264)

**Result date**: 2026-12-26 · **Data**: synthetic seed data only · **Production**: not touched, not observed

## Observed results (disposable local PostgreSQL 16)

| Rehearsal | Result |
|---|---|
| Restore shop A, keep newer writes of shop B | Pass. After damage to A (stock zeroed, payments deleted, signed-document hash erased) and new writes in B, the selective restore left both fingerprints identical: A to its state at T0, B to its state after the new writes. |
| Totals of A after restore | 85 issued invoices, gross 335476.68; 1 payment, 161.40; stock on hand 942.000; ledger 62 rows, sum 942.000; 1 signed document and 3 archived invoice PDF checksums unchanged. |
| Recovery time (database step only) | Export 30 s, restore 1.5 s. 17 MB dump. Not representative of production size; excludes detection, decision and branch creation. |
| Loss window for A | Everything A wrote after T0 (the restore point). B loses nothing. |
| Failed deployment (a migration that fails half way) | `prisma-migrate-deploy-exit.ts` exits 1, so Cloud Build stops before deploying. The first statement stayed applied (not transactional). A redeploy fails with P3009 until `prisma migrate resolve --rolled-back <name>`; then it passes. Data of A unchanged. 6 s. |
| App rollback to `v2026.12.13-release-1` on today's schema | **Fail. Not safe.** The old Prisma client read 218 of 219 models; `NotificationOutbox` failed on the new value `LEAVE_REQUEST_CANCELLED`. The schema check lists 44 hazards, including `InvoiceSequence.legal_entity_id` and `CreditNoteSequence.legal_entity_id`, now required: the old app cannot create a number series. |

### Defects the drill found in the restore tooling (fixed)

1. The schema check refused every run: two foreign keys exist only in migration SQL.
2. Export stopped with `ENOBUFS` above 1 MB of output per table.
3. Import failed on generated columns (`catalog_items.sku_search`).
4. Users lost their selected shop: the purge cleared `users.active_tenant_id` and nothing restored it.

Expected difference after a restore: `catalog_items.revision` is stamped anew, so open editors get a conflict.

## Topology, as configured in the repository

Cloud Run `core-api` and `core-api-pdf-worker` (europe-west3) and Firebase Hosting/Auth in `auto-core-platform-vande`;
Neon PostgreSQL (shared schema, all shops); GCS buckets for invoice PDFs, branding, media and imports; Cloud Tasks
`pdf-queue` and `notification-queue`; Cloud Scheduler; Upstash Redis.

**Shared recovery is only the selective restore above.** A Neon branch or point-in-time restore of the whole store
rewinds every shop and must not be reported as recovery of one shop.

## Differences between repository settings and the intended separation

Read from files only. The deployed services were not inspected.

- Demo, QA and UAT share one project, database secret (`DATABASE_URL_UAT`), identities, buckets and queues. There is no separate production environment.
- `cloudbuild.staging.yaml` uses the same Firebase project and `DATABASE_URL_UAT`. Its trigger must stay off (see [environments.md](./environments.md)).
- `cloudbuild.yaml` deploys the backend to `auto-core-platform-vande`; `environments.md` and `infra/` name `auto-core-platform`.
- `infra/main.tf` has 512 MiB and 1 minimum instance; `cloudbuild.yaml` deploys 1 GiB and 0.
- `_CORE_API_RUNTIME_SA` and `_PDF_WORKER_RUNTIME_SA` are empty, so the least-privilege accounts of `infra/runtime-accounts` are not used unless the trigger sets them.
- The landing demo tenant lives in the same database as real tenants.

A demo reset (`prisma db seed`, which wipes all tenants, and the UI audit seed) now runs only against a local database.

## Repeat the rehearsal

Use a throwaway database or Neon branch. Never the live database.

```bash
# <primary> = disposable database with two shops, <clone> = its copy at the restore point
node tools/tenant-restore/fingerprint.mjs <primary> <tenant-a> > before.json
CONFIRM_TENANT_ID=<tenant-a> DRY_RUN=0 bash tools/tenant-restore/export-tenant-data.sh <clone> <tenant-a> dump.sql
CONFIRM_TENANT_ID=<tenant-a> DRY_RUN=0 bash tools/tenant-restore/restore-tenant-data.sh <primary> <tenant-a> dump.sql
node tools/tenant-restore/fingerprint.mjs <primary> <tenant-a> > after.json
node tools/tenant-restore/fingerprint.mjs --compare before.json after.json   # expect: identical
# before an app rollback
node tools/release-rollback/check-rollback-compatibility.mjs <previous-release-tag>
```

`dump.sql` holds personal data when the source does: keep it off shared disks and delete it afterwards.

**Rollback rule**: if the check lists a hazard, do not roll the app back; fix forward, or restore the database to
the point before the deployment (all shops lose their newer writes).

## Alerts

`infra/monitoring_operations_alerts.tf` defines them. The log patterns are tested against the real log lines
(`operational-signals.spec.ts`); **no alert has been applied or fired in Cloud Monitoring yet.**

| Case | Signal |
|---|---|
| Failed save | 5xx on POST, PUT, PATCH or DELETE |
| Queue delay | 95th percentile dispatch delay above 2 minutes (`pdf-queue`, `notification-queue`) |
| Delayed PDF | PDF cannot be queued, PDF worker answers 5xx, `pdf-queue` delay |
| Backup failure | `check-backup.mjs` reports `failed`, or no `ok` for 23 hours |
| Mail failure | `mail_delivery_failed` (outbox or e-invoice, final state only) |

Apply into the project that runs the services, resource by resource so the Cloud Run definition is not touched:

```bash
terraform -chdir=infra apply -var project_id=auto-core-platform-vande -var service_name=core-api \
  -var 'ops_alert_notification_channel_ids=["<channel id>"]' \
  -target=google_logging_metric.operations -target=google_monitoring_alert_policy.operations_log \
  -target=google_monitoring_alert_policy.queue_delay -target=google_monitoring_alert_policy.pdf_worker_errors \
  -target=google_logging_metric.backup_check -target=google_monitoring_alert_policy.backup_failed
```

(`infra/` also requires the other variables without a default; pass the values of the environment's tfvars.)

Backup check, on a fresh point-in-time branch, scheduled at least daily:

```bash
node tools/tenant-restore/check-backup.mjs <branch-url> --max-age-minutes <rpo> --project auto-core-platform-vande
```

## Personal data in logs and traces

E-mail addresses, IBANs and international phone numbers are masked in application logs and Sentry. The client IP
is no longer in the HTTP request log (the audit log still keeps it). Names and free text cannot be recognised by
shape and can still appear in an error message.

## Unresolved risks

- No RPO or RTO is agreed or recorded, so the measured times cannot be judged.
- Nothing was rehearsed on Neon; its history retention is unverified.
- A database restore does not restore stored files. Signed PDFs were compared by checksum only; bucket versioning is unverified.
- App rollback to the previous release is unsafe (above).
- One shared environment for demo and UAT; no separate production.

## Next decision (owner: Operations)

Agree RPO and RTO, then decide whether to provision a separate production project and database before a real
dealership switches. Until then, roll forward after a bad release.
