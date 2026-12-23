import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SKONTO_DEADLINE_SORT } from './purchase-invoice-skonto-sort.js';

type SortOrder = 'asc' | 'desc';

/** Sorts of the offset list; `vendor.name` orders by the supplier's name. */
const OFFSET_SORTS: Record<
  string,
  (order: SortOrder) => Prisma.PurchaseInvoiceOrderByWithRelationInput
> = {
  vendor_invoice_number: (order) => ({ vendor_invoice_number: order }),
  'vendor.name': (order) => ({ vendor: { name: order } }),
  status: (order) => ({ status: order }),
  invoice_date: (order) => ({ invoice_date: order }),
  due_date: (order) => ({ due_date: order }),
  total_amount: (order) => ({ total_amount: order }),
  createdAt: (order) => ({ createdAt: order }),
};

/** The id tiebreaker keeps rows with equal values in one place across pages. */
export function purchaseInvoiceOffsetOrderBy(
  sortBy: string,
  order: SortOrder,
): Prisma.PurchaseInvoiceOrderByWithRelationInput[] {
  if (!Object.hasOwn(OFFSET_SORTS, sortBy)) {
    throw new BadRequestException(
      `Invalid sortBy field: ${sortBy}. Allowed: ${[...Object.keys(OFFSET_SORTS), SKONTO_DEADLINE_SORT].join(', ')}`,
    );
  }
  return [OFFSET_SORTS[sortBy](order), { id: order }];
}
