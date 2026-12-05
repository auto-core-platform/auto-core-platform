import { BadRequestException } from '@nestjs/common';
import type {
  MigrationManifest,
  MigrationValidationIssue,
} from './migration-manifest.types.js';
import { MIGRATION_MANIFEST_ERROR_CODES } from './migration-manifest.errors.js';
import { validateMigrationBundle } from './migration-manifest.validator.js';

export type MigrationUploadAssessedStats = {
  sha256: string;
  dataRowCount: number;
};

/** Minimal file identity for uploads whose bytes are only available as stats. */
export type MigrationUploadFileIdentity = {
  originalname?: string;
  buffer?: Buffer;
};

/** Single-file uploads cannot recompute these control sums; the dry-run reports them with the difference. */
const DEFERRED_TO_DRY_RUN: ReadonlyArray<{ field: string; file: string }> = [
  { field: 'control_totals.stock_value', file: 'stock_opening.csv' },
  { field: 'control_totals.document_totals', file: 'legacy_documents.csv' },
  {
    field: 'control_totals.domain_counts.legacy_documents',
    file: 'legacy_documents.csv',
  },
];

function isDeferredToDryRun(issue: MigrationValidationIssue): boolean {
  return (
    issue.code ===
      MIGRATION_MANIFEST_ERROR_CODES.MIGRATION_CONTROL_TOTAL_NOT_RECONCILED &&
    DEFERRED_TO_DRY_RUN.some(
      (entry) => entry.field === issue.field && entry.file === issue.file,
    )
  );
}

export function assertCanonicalMigrationUploadAllowed(
  file: MigrationUploadFileIdentity,
  migrationManifest: MigrationManifest | undefined,
  assessed?: MigrationUploadAssessedStats,
): void {
  if (!migrationManifest) {
    return;
  }
  const fileName = file.originalname?.trim();
  if (!fileName) {
    return;
  }
  const buffer = file.buffer;
  const issues = validateMigrationBundle({
    manifest: migrationManifest,
    files: buffer ? { [fileName]: buffer } : {},
    allowPartialFiles: true,
    presentFileNames: buffer ? undefined : [fileName],
    presentFileStats:
      assessed && !buffer
        ? {
            [fileName]: {
              sha256: assessed.sha256,
              rowCount: assessed.dataRowCount,
            },
          }
        : undefined,
  });
  const blocking = issues.filter((issue) => !isDeferredToDryRun(issue));
  if (blocking.length === 0) {
    return;
  }
  throw new BadRequestException({
    code:
      blocking[0]?.code ??
      MIGRATION_MANIFEST_ERROR_CODES.MIGRATION_MANIFEST_SCHEMA_INVALID,
    message: blocking[0]?.message ?? 'Migration manifest validation failed',
    issues: blocking,
  });
}
