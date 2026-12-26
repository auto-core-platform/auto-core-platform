import { PurchaseInvoiceStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import { resolvePurchaseInvoiceOwner } from './accounting-export-purchase-invoices.js';
import { billsPostedIn } from '../../purchase/purchase-posting-date.js';

export type AccountingExportDraftCounts = {
  purchaseInvoices: number;
  creditNotes: number;
};

type DraftScope = {
  tenantId: string;
  legalEntityId: string;
  /** Without a start every draft up to `dateTo` counts (first lock date). */
  dateFrom: Date | null;
  dateTo: Date;
  authorizedSiteIds: Set<string>;
};

function documentDateFilter({ dateFrom, dateTo }: DraftScope) {
  const range = buildExportDocumentDateFilter(dateFrom ?? dateTo, dateTo);
  return dateFrom ? range : { lt: range.lt };
}

/**
 * Drafts are not part of any export, so they are counted on their own. A bill
 * belongs to the same entity as in the export; one without an owner counts too,
 * like its "legal entity missing" blocker once posted.
 */
async function countDraftPurchaseInvoices(
  prisma: PrismaService,
  scope: DraftScope,
): Promise<number> {
  const [drafts, entities] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: scope.tenantId,
        status: PurchaseInvoiceStatus.DRAFT,
        ...billsPostedIn(documentDateFilter(scope)),
      },
      select: {
        legal_entity_id: true,
        lines: {
          select: {
            purchase_order_item: {
              select: {
                purchase_order: {
                  select: {
                    site_id: true,
                    site: { select: { legal_entity_id: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: scope.tenantId, is_active: true },
      select: { id: true },
    }),
  ]);
  const entityIds = entities.map((entity) => entity.id);
  return drafts.filter((draft) => {
    const owner = resolvePurchaseInvoiceOwner(draft, entityIds);
    const ownEntity =
      owner.legalEntityId === null ||
      owner.legalEntityId === scope.legalEntityId;
    return (
      ownEntity &&
      (owner.siteId === null || scope.authorizedSiteIds.has(owner.siteId))
    );
  }).length;
}

export async function loadAccountingExportDraftCounts(
  prisma: PrismaService,
  scope: DraftScope,
): Promise<AccountingExportDraftCounts> {
  const [purchaseInvoices, creditNotes] = await Promise.all([
    countDraftPurchaseInvoices(prisma, scope),
    prisma.creditNote.count({
      where: {
        tenant_id: scope.tenantId,
        legal_entity_id: scope.legalEntityId,
        site_id: { in: [...scope.authorizedSiteIds] },
        status: 'DRAFT',
        date: documentDateFilter(scope),
      },
    }),
  ]);
  return { purchaseInvoices, creditNotes };
}
