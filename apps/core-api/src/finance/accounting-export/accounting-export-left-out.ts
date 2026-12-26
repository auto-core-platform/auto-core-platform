import { Prisma } from '@prisma/client';
import {
  isCustomerMoneyKind,
  type AccountingExportBlocker,
  type AccountingExportBlockerCode,
  type AccountingExportCandidate,
  type AccountingExportDocumentKind,
  type AccountingExportLeftOut,
  type AccountingExportLeftOutDocument,
} from './accounting-export.types.js';

/** Incoming bills the profile cannot carry (AUT-2430). */
const PURCHASE_LIMIT_CODES: ReadonlySet<AccountingExportBlockerCode> = new Set([
  'PURCHASE_PROFILE_UNSUPPORTED',
  'PURCHASE_TAX_RATE_UNSUPPORTED',
  'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
]);

/**
 * Sales documents the profile cannot book however it is configured: a tax mode
 * the format has no key for (margin scheme with RZL, 0 % invoices) and cancelled
 * invoices, which carry no posting (AUT-2876).
 */
const DOCUMENT_LIMIT_CODES: ReadonlySet<AccountingExportBlockerCode> = new Set([
  'UNSUPPORTED_EXPORT_TAX_MODE',
  'CANCELLED_DOCUMENT',
]);

function isLimitCode(code: AccountingExportBlockerCode): boolean {
  return PURCHASE_LIMIT_CODES.has(code) || DOCUMENT_LIMIT_CODES.has(code);
}

type Blocked = {
  kind: AccountingExportDocumentKind;
  blockers: readonly AccountingExportBlocker[];
};

function leftOutReason(candidate: Blocked): AccountingExportBlocker | null {
  // AUT-4531: a payment on an invoice that can never get a customer account.
  if (isCustomerMoneyKind(candidate.kind)) {
    const beyondRepair = candidate.blockers.find(
      (entry) => entry.code === 'LEGACY_DOCUMENT_UNSUPPORTED',
    );
    if (beyondRepair) return beyondRepair;
  }
  const purchase = candidate.blockers.find((entry) =>
    PURCHASE_LIMIT_CODES.has(entry.code),
  );
  if (purchase) {
    return purchase;
  }
  // A fixable problem (missing account, ownership) still blocks the run, so
  // the document stays blocked until it is fixed.
  if (!candidate.blockers.every((entry) => isLimitCode(entry.code))) {
    return null;
  }
  return (
    candidate.blockers.find((entry) => DOCUMENT_LIMIT_CODES.has(entry.code)) ??
    null
  );
}

/**
 * Documents the profile cannot carry stay visible but must not block the run:
 * nobody can fix a posted document, so they are left out of the export file
 * and reported in the preview, the manifest and the run history.
 */
export function isLeftOutOfExport(candidate: Blocked): boolean {
  return leftOutReason(candidate) !== null;
}

export function summarizeLeftOut(
  candidates: readonly AccountingExportCandidate[],
): AccountingExportLeftOut {
  const documents: AccountingExportLeftOutDocument[] = [];
  for (const candidate of candidates) {
    const reason = leftOutReason(candidate);
    if (reason) {
      documents.push({
        id: candidate.id,
        kind: candidate.kind,
        number: candidate.number,
        date: candidate.date,
        grossTotal: candidate.grossTotal ?? null,
        code: reason.code,
        message: reason.message,
      });
    }
  }
  const gross = documents.reduce(
    (sum, document) => sum.add(document.grossTotal ?? 0),
    new Prisma.Decimal(0),
  );
  return {
    documentCount: documents.length,
    grossTotal: gross.toFixed(2),
    documents,
  };
}
