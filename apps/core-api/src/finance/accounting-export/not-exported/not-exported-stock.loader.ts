import { Prisma, TransactionType } from '@prisma/client';
import { isRevaluationGegenbuchung } from '../../../inventory/revalue-unvalued-adjustments.plan.js';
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

type LinkedRow = {
  createdAt: Date;
  note: string | null;
  reversal_of_transaction_id: string | null;
  cost_basis: Prisma.Decimal | null;
};

type Movement = LinkedRow & {
  type: TransactionType;
  reversal_of: LinkedRow | null;
  reversed_by: LinkedRow[];
};

const month = (row: LinkedRow) =>
  calendarDateInTimeZone(row.createdAt).slice(0, 7);

/**
 * A correction without a cost that leaves nothing to book: either half of a revaluation pair (AUT-1050, the valued
 * replacement is in the booking file), or a correction and its reversal within one month. A reversal in a later
 * month stays, with its original: each month's books need their own entry.
 */
function isSettledCorrection(row: Movement): boolean {
  if (row.type !== TransactionType.ADJUSTMENT) return false;
  if (isRevaluationGegenbuchung(row)) return true;
  if (row.reversed_by.some(isRevaluationGegenbuchung)) return true;
  return [row.reversal_of, ...row.reversed_by].some(
    (other) => other !== null && month(other) === month(row),
  );
}

const LINKED_SELECT = {
  createdAt: true,
  note: true,
  reversal_of_transaction_id: true,
  cost_basis: true,
} as const;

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
      ...LINKED_SELECT,
      reversal_of: { select: LINKED_SELECT },
      reversed_by: { select: LINKED_SELECT },
      item: { select: { sku: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
  });
  const open = movements.filter((movement) => !isSettledCorrection(movement));
  return open.map((movement) => ({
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
