import type { Prisma } from '@prisma/client';

/** Stable line order of sales documents: explicit position first, legacy rows fall back to createdAt, id. */
export const DOCUMENT_LINE_ORDER: Array<
  | { position: Prisma.SortOrder }
  | { createdAt: Prisma.SortOrder }
  | { id: Prisma.SortOrder }
> = [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];

/**
 * Invoice line order. Legacy rows all carry position 0 and one createdAt, so the order falls back
 * to the source workshop task and line (capture order), then description, never to the random id
 * alone (AUT-2540). Lines without a workshop source (e.g. shop supplies) sort last.
 */
export const INVOICE_ITEM_LINE_ORDER: Array<
  | { position: Prisma.SortOrder }
  | { createdAt: Prisma.SortOrder }
  | { description: Prisma.SortOrder }
  | { id: Prisma.SortOrder }
  | {
      workshop_task_line_item: {
        workshop_task: { createdAt: Prisma.SortOrder };
      };
    }
  | { workshop_task_line_item: { createdAt: Prisma.SortOrder } }
> = [
  { position: 'asc' },
  { workshop_task_line_item: { workshop_task: { createdAt: 'asc' } } },
  { workshop_task_line_item: { createdAt: 'asc' } },
  { createdAt: 'asc' },
  { description: 'asc' },
  { id: 'asc' },
];
