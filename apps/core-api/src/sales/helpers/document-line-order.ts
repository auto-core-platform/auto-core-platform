import type { Prisma } from '@prisma/client';

/** Stable line order of sales documents: explicit position first, legacy rows fall back to createdAt, id. */
export const DOCUMENT_LINE_ORDER: Array<
  | { position: Prisma.SortOrder }
  | { createdAt: Prisma.SortOrder }
  | { id: Prisma.SortOrder }
> = [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
