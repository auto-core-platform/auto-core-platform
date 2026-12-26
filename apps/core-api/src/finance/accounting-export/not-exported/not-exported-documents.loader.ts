import { allocationRulesForProfile } from '../accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from '../accounting-export-candidates.js';
import { isLeftOutOfExport } from '../accounting-export-left-out.js';
import { accountingExportDocumentHref } from '../accounting-export-readiness.js';
import type {
  AccountingExportCandidate,
  AccountingExportDocumentKind,
} from '../accounting-export.types.js';
import type { NotExportedItem, NotExportedKind } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

const SUPPLIER_KINDS: ReadonlySet<AccountingExportDocumentKind> = new Set([
  'PURCHASE_INVOICE',
  'VENDOR_CREDIT_NOTE',
  'VEHICLE_PURCHASE',
]);

/** A cancelled invoice carries no booking, so nothing is missing for it. */
function isMissingDocument(candidate: AccountingExportCandidate): boolean {
  return (
    isLeftOutOfExport(candidate) &&
    !candidate.blockers.some((entry) => entry.code === 'CANCELLED_DOCUMENT')
  );
}

/**
 * Documents the export format of this company cannot book (margin scheme with RZL or BMD, supplier bills with BMD).
 * Derived from the export itself, so they leave the list as soon as the format carries them.
 */
export async function loadUnsupportedDocumentItems({
  prisma,
  tenantId,
  legalEntityId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const profile = await prisma.legalEntityAccountingProfile.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { profile_code: true, serializer_params: true },
  });
  const candidates = await loadAccountingExportCandidates(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
    allocationRulesForProfile(
      profile?.profile_code ?? null,
      profile?.serializer_params,
    ),
    new Set(siteIds),
  );
  return candidates.filter(isMissingDocument).map((candidate) => {
    const kind: NotExportedKind = SUPPLIER_KINDS.has(candidate.kind)
      ? 'SUPPLIER_DOCUMENT_UNSUPPORTED'
      : 'SALES_DOCUMENT_UNSUPPORTED';
    return {
      id: candidate.id,
      kind,
      date: candidate.periodDate ?? candidate.date,
      siteId: candidate.siteId || null,
      reference: candidate.number ?? '',
      party: candidate.partyName ?? null,
      quantity: null,
      amount: candidate.grossTotal ?? null,
      discount: null,
      href: accountingExportDocumentHref(
        candidate.kind,
        candidate.invoiceId ?? candidate.id,
        candidate.inventoryItemId,
      ),
    };
  });
}
