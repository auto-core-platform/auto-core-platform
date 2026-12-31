/**
 * Applies the GCS lifecycle policy to the invoice PDF bucket.
 * Safe to run multiple times (idempotent — GCS replaces the full lifecycle config).
 *
 * No rule may delete archived documents by age (ADR-0059): the statutory period depends on country
 * and document type and can stay open longer. Only the ephemeral weekly reports expire.
 *
 * Usage:
 *   npx tsx scripts/apply-gcs-lifecycle.ts
 *
 * Required env vars:
 *   INVOICE_PDF_BUCKET   — target bucket name
 *   GCP_CREDENTIALS      — optional JSON string (fallback: ADC)
 */

import { Storage } from '@google-cloud/storage';
import { isDirectRun } from './is-direct-run.mjs';

import { WEEKLY_REPORT_EPHEMERAL_GCS_LIFECYCLE_RULE } from '../src/common/pdf/weekly-report-pdf-bucket.js';

export const LIFECYCLE_RULES = [
  {
    action: { type: 'SetStorageClass' as const, storageClass: 'COLDLINE' },
    condition: { age: 90 },
  },
  WEEKLY_REPORT_EPHEMERAL_GCS_LIFECYCLE_RULE,
];

/** Re-export for callers that reference the ephemeral rule directly. */
export const EPHEMERAL_WEEKLY_REPORT_LIFECYCLE_RULE =
  WEEKLY_REPORT_EPHEMERAL_GCS_LIFECYCLE_RULE;

/** Separate staging lifecycle rule for direct import uploads (never added to INVOICE_PDF_BUCKET). */
export const IMPORT_UPLOAD_STAGING_LIFECYCLE_RULE = {
  action: { type: 'Delete' as const },
  condition: {
    age: 1,
    matchesPrefix: ['imports/staging/'],
  },
};

export async function applyGcsLifecycle(): Promise<void> {
  const bucketName = process.env.INVOICE_PDF_BUCKET;
  if (!bucketName) {
    throw new Error('INVOICE_PDF_BUCKET environment variable is not set.');
  }

  let storage: Storage;
  const credentials = process.env.GCP_CREDENTIALS;
  if (credentials) {
    try {
      storage = new Storage({ credentials: JSON.parse(credentials) });
    } catch (err) {
      throw new Error(
        `Failed to parse GCP_CREDENTIALS JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    storage = new Storage();
  }

  const bucket = storage.bucket(bucketName);

  await bucket.setMetadata({ lifecycle: { rule: LIFECYCLE_RULES } });

  console.log(`Lifecycle policy applied to bucket "${bucketName}" with rules:`);
  LIFECYCLE_RULES.forEach((rule, i) => {
    console.log(
      `  [${i + 1}] action=${JSON.stringify(rule.action)}  condition=${JSON.stringify(rule.condition)}`,
    );
  });
}

// Only execute when run directly (not when imported in tests)
if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  applyGcsLifecycle()
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      console.error(
        err instanceof Error ? err.message : 'Unexpected error: ' + String(err),
      );
      process.exit(1);
    });
}
