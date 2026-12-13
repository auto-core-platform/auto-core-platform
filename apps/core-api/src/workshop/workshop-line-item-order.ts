import type { Prisma } from '@prisma/client';

/**
 * AUT-1934: one stable line order for task line items in editor, estimate
 * snapshot/PDF, approval page and invoice draft: capture order (createdAt),
 * id only as last-resort tiebreak. Batch inserts space createdAt per line.
 */
export const WORKSHOP_LINE_ITEM_ORDER: Prisma.WorkshopTaskLineItemOrderByWithRelationInput[] =
  [{ createdAt: 'asc' }, { id: 'asc' }];

/** createdAt for the index-th line of a batch so submitted order survives equal tx timestamps. */
export function lineItemCreatedAt(base: Date, index: number): Date {
  return new Date(base.getTime() + index);
}
