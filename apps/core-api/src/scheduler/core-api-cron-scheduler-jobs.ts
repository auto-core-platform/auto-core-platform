import type { CoreApiCronJobName } from './core-api-cron-job-name.js';

/**
 * Cloud Scheduler cron per registry job for `SCHEDULER_MODE=http` (AUT-903).
 * One entry per name in `core-api-cron-job-names.ts`; the spec fails when a registry
 * job has no entry here. `null` marks a registry job that is deliberately not scheduled
 * on QA. Runbook: docs/internal/05-Runbooks/core-api-http-cron.md.
 */
export const CORE_API_CRON_SCHEDULER_TIME_ZONE = 'Europe/Vienna';

export const CORE_API_CRON_SCHEDULER_SCHEDULES = {
  'autoscout24-dms-deactivation-retry': '*/20 * * * *',
  'autosign-evidence-purge': '41 3 * * *',
  'autosign-signature-reconcile': '7 * * * *',
  'autosign-signature-sync': '*/2 * * * *',
  'cash-movement-recovery': '* * * * *',
  'cash-register-duties': '17 * * * *',
  'customer-consent-proof-purge': '23 3 * * *',
  'customer-note-retention-purge': '29 3 * * *',
  'document-branding-extraction-recovery': '*/20 * * * *',
  'document-branding-upload-recovery': '*/20 * * * *',
  'domain-event-consumer-recovery': '*/20 * * * *',
  'e-invoice-publication': '*/20 * * * *',
  'german-register-export': '* * * * *',
  'hr-shift-close': '0 * * * *',
  'import-job-row-purge': '31 3 * * *',
  'import-job-upload-purge': '47 3 * * *',
  'import-job-worker-recovery': '*/20 * * * *',
  'inventory-price-ops-job': '0 * * * *',
  'landing-demo-access-cleanup': '0 3 * * *',
  'mechanic-shift-close': '0 * * * *',
  'notification-outbox-recovery': '*/20 * * * *',
  'notification-outbox-body-purge': '17 3 * * *',
  'online-booking-request-expiry': '*/5 * * * *',
  'online-booking-request-retention': '13 4 * * *',
  'push-device-cleanup': '37 3 * * *',
  'registration-intake-byte-purge': '*/20 * * * *',
  'registration-intake-expiry': '0 * * * *',
  'stock-transfer-reservation-expiry': '0 * * * *',
  'webhook-delivery-runner': '* * * * *',
  'workshop-check-in-orphan-upload-cleanup': '*/20 * * * *',
  'workshop-command-session-purge': '0 * * * *',
} as const satisfies Record<CoreApiCronJobName, string | null>;

/**
 * Registry jobs added after QA moved to Cloud Scheduler (2026-11-02) whose Scheduler job
 * has not been created on QA yet. They keep their intended schedule above, but are NOT
 * live on QA. Not `null`: these are missing jobs, not deliberate exclusions. Remove an
 * entry once Infra has created the job (or switch it to `null` if Infra confirms it is
 * intentionally excluded).
 */
export const CORE_API_CRON_SCHEDULER_PENDING_ON_QA = [
  'inventory-price-ops-job',
  'stock-transfer-reservation-expiry',
  'customer-note-retention-purge',
  'online-booking-request-expiry',
  'online-booking-request-retention',
  'autosign-signature-reconcile',
  'autosign-signature-sync',
  'autosign-evidence-purge',
  'e-invoice-publication',
  'cash-movement-recovery',
  'cash-register-duties',
  'german-register-export',
] as const satisfies readonly CoreApiCronJobName[];

export function findCronSchedulerDrift(
  registryNames: readonly string[],
  schedules: Record<string, string | null>,
): { missing: string[]; unknown: string[] } {
  return {
    missing: registryNames.filter((name) => !(name in schedules)),
    unknown: Object.keys(schedules).filter(
      (name) => !registryNames.includes(name),
    ),
  };
}
