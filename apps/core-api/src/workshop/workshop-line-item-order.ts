import type { Prisma } from '@prisma/client';

/**
 * AUT-1934: one stable line order for task line items in editor, estimate
 * snapshot/PDF, approval page and invoice draft: the place chosen by the user
 * (AUT-4061), else capture order (createdAt), id only as last-resort tiebreak.
 * Batch inserts space createdAt per line.
 */
export const WORKSHOP_LINE_ITEM_ORDER: Prisma.WorkshopTaskLineItemOrderByWithRelationInput[] =
  [
    { position: { sort: 'asc', nulls: 'last' } },
    { createdAt: 'asc' },
    { id: 'asc' },
  ];

/** AUT-4061: the same order for the tasks of an order; sequence breaks ties of one transaction. */
export const WORKSHOP_TASK_ORDER: Prisma.WorkshopTaskOrderByWithRelationInput[] =
  [
    { position: { sort: 'asc', nulls: 'last' } },
    { createdAt: 'asc' },
    { sequence: 'asc' },
    { id: 'asc' },
  ];

type Sortable = {
  id: string;
  position?: number | null;
  createdAt?: Date;
  sequence?: number;
};

/** {@link WORKSHOP_TASK_ORDER} and {@link WORKSHOP_LINE_ITEM_ORDER} for rows already loaded. */
export function compareWorkshopSortOrder(a: Sortable, b: Sortable): number {
  const unmoved = Number.MAX_SAFE_INTEGER;
  return (
    (a.position ?? unmoved) - (b.position ?? unmoved) ||
    (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
    (a.sequence ?? 0) - (b.sequence ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

/** createdAt for the index-th line of a batch so submitted order survives equal tx timestamps. */
export function lineItemCreatedAt(base: Date, index: number): Date {
  return new Date(base.getTime() + index);
}
