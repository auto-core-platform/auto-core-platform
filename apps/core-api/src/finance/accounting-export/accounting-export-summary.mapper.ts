import type { AccountingExportWithdrawReason } from './accounting-export-withdraw.js';
import { buildAccountingExportFilenameForRun } from './accounting-export-serializer.registry.js';
import type {
  AccountingExportLeftOut,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';

export const ACCOUNTING_EXPORT_SUMMARY_SELECT = {
  id: true,
  legal_entity_id: true,
  date_from: true,
  date_to: true,
  file_sha256: true,
  document_count: true,
  row_count: true,
  byte_length: true,
  createdAt: true,
  created_by_user_id: true,
  site_ids: true,
  profile_snapshot: true,
  document_manifest: true,
  left_out: true,
  file_name: true,
  withdrawn_at: true,
  withdrawn_by_user_id: true,
  withdrawn_reason: true,
} as const;

export function readExportSiteIds(siteIds: unknown): string[] {
  return Array.isArray(siteIds) ? (siteIds as string[]) : [];
}

type ExportRunFilenameSource = {
  id: string;
  legal_entity_id: string;
  date_from: Date;
  date_to: Date;
  profile_snapshot: unknown;
  file_name?: string | null;
};

const NO_LEFT_OUT: AccountingExportLeftOut = {
  documentCount: 0,
  grossTotal: '0.00',
  documents: [],
};

/** Runs created before AUT-2876 stored nothing; they read as "nothing left out". */
export function readLeftOut(value: unknown): AccountingExportLeftOut {
  if (
    value &&
    typeof value === 'object' &&
    Array.isArray((value as AccountingExportLeftOut).documents)
  ) {
    return value as AccountingExportLeftOut;
  }
  return NO_LEFT_OUT;
}

export function exportRunFilename(exportRun: ExportRunFilenameSource): string {
  // New runs store their readable name; older runs keep the legacy one (AUT-2596).
  if (exportRun.file_name) {
    return exportRun.file_name;
  }
  return buildAccountingExportFilenameForRun(
    (exportRun.profile_snapshot as AccountingExportProfileSnapshot).profileCode,
    {
      legalEntityId: exportRun.legal_entity_id,
      dateFrom: exportRun.date_from.toISOString().slice(0, 10),
      dateTo: exportRun.date_to.toISOString().slice(0, 10),
      runId: exportRun.id,
    },
  );
}

export function serializeCreatedExport(exportRun: {
  id: string;
  legal_entity_id: string;
  date_from: Date;
  date_to: Date;
  file_sha256: string;
  document_count: number;
  row_count: number;
  createdAt: Date;
  profile_snapshot: unknown;
  left_out?: unknown;
  file_name?: string | null;
}) {
  const resolvedFilename = exportRunFilename(exportRun);

  return {
    id: exportRun.id,
    filename: resolvedFilename,
    dateFrom: exportRun.date_from.toISOString().slice(0, 10),
    dateTo: exportRun.date_to.toISOString().slice(0, 10),
    sha256: exportRun.file_sha256,
    documentCount: exportRun.document_count,
    rowCount: exportRun.row_count,
    leftOutCount: readLeftOut(exportRun.left_out).documentCount,
    createdAt: exportRun.createdAt.toISOString(),
  };
}

export function serializeExportSummary(
  exportRun: {
    id: string;
    legal_entity_id: string;
    date_from: Date;
    date_to: Date;
    file_sha256: string;
    document_count: number;
    row_count: number;
    byte_length: number;
    createdAt: Date;
    created_by_user_id: string | null;
    profile_snapshot: unknown;
    left_out?: unknown;
    file_name?: string | null;
    withdrawn_at?: Date | null;
    withdrawn_by_user_id?: string | null;
    withdrawn_reason?: string | null;
  },
  creatorNames: ReadonlyMap<string, string>,
) {
  const leftOut = readLeftOut(exportRun.left_out);
  return {
    id: exportRun.id,
    legalEntityId: exportRun.legal_entity_id,
    dateFrom: exportRun.date_from.toISOString().slice(0, 10),
    dateTo: exportRun.date_to.toISOString().slice(0, 10),
    filename: exportRunFilename(exportRun),
    sha256: exportRun.file_sha256,
    documentCount: exportRun.document_count,
    rowCount: exportRun.row_count,
    byteLength: exportRun.byte_length,
    leftOutCount: leftOut.documentCount,
    leftOutGross: leftOut.grossTotal,
    createdAt: exportRun.createdAt.toISOString(),
    createdByUserId: exportRun.created_by_user_id,
    createdByName: creatorNames.get(exportRun.created_by_user_id ?? '') ?? null,
    withdrawnAt: exportRun.withdrawn_at?.toISOString() ?? null,
    withdrawnReason:
      (exportRun.withdrawn_reason as AccountingExportWithdrawReason | null) ??
      null,
    withdrawnByName:
      creatorNames.get(exportRun.withdrawn_by_user_id ?? '') ?? null,
    profileCode: (exportRun.profile_snapshot as AccountingExportProfileSnapshot)
      .profileCode,
  };
}
