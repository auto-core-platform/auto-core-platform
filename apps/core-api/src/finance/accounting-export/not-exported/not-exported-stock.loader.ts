import { TransactionType } from '@prisma/client';
import { calendarDateInTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { accountingExportDocumentHref } from '../accounting-export-readiness.js';
import { buildExportInstantFilter } from '../accounting-export-period.js';
import type { NotExportedItem, NotExportedKind } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

const MOVEMENT_KIND: Partial<Record<TransactionType, NotExportedKind>> = {
  ADJUSTMENT: 'STOCK_CORRECTION_NO_COST',
  SALE_ISSUE: 'PARTS_ISSUE',
  WORKSHOP_CONSUMPTION: 'PARTS_ISSUE',
  PURCHASE_RECEIPT: 'GOODS_RECEIPT',
};

/** Parts movements without a booking: issues, receipts and corrections without a cost. */
export async function loadStockItems({
  prisma,
  tenantId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const movements = await prisma.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      createdAt: buildExportInstantFilter(dateFrom, dateTo),
      OR: [
        // With a cost the correction is in the booking file.
        { type: TransactionType.ADJUSTMENT, cost_basis: null },
        {
          type: {
            in: [
              TransactionType.SALE_ISSUE,
              TransactionType.WORKSHOP_CONSUMPTION,
              TransactionType.PURCHASE_RECEIPT,
            ],
          },
        },
      ],
    },
    select: {
      id: true,
      type: true,
      site_id: true,
      item_id: true,
      quantity: true,
      cost_basis: true,
      createdAt: true,
      item: { select: { sku: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
  });
  return movements.map((movement) => ({
    id: movement.id,
    kind: MOVEMENT_KIND[movement.type]!,
    date: calendarDateInTimeZone(movement.createdAt),
    siteId: movement.site_id,
    reference: `${movement.item.sku} ${movement.item.name}`,
    party: null,
    quantity: movement.quantity.toString(),
    amount: movement.cost_basis
      ? movement.quantity.mul(movement.cost_basis).toFixed(2)
      : null,
    discount: null,
    href: accountingExportDocumentHref(
      'STOCK_ADJUSTMENT',
      movement.id,
      movement.item_id,
    ),
  }));
}
