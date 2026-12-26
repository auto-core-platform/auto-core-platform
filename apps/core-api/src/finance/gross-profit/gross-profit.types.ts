import type { Prisma } from '@prisma/client';

export const GROSS_PROFIT_ROWS = [
  'labour',
  'parts_workshop',
  'parts_counter',
  'external',
  'cars',
  'other',
] as const;

export type GrossProfitRowKey = (typeof GROSS_PROFIT_ROWS)[number];

export type GrossProfitDocumentKind =
  'invoice' | 'credit_note' | 'credit_note_reversal';

/** What one document adds to one row. Credit notes are negative. */
export type GrossProfitEntry = {
  row: GrossProfitRowKey;
  id: string;
  kind: GrossProfitDocumentKind;
  revenue: Prisma.Decimal;
  /** Part of `revenue` whose cost is known (all of it for labour, which carries no cost). */
  knownRevenue: Prisma.Decimal;
  cost: Prisma.Decimal;
  hours: Prisma.Decimal;
};

export type ItemCost = {
  /** Cost of the whole invoice line as far as it is known. */
  cost: Prisma.Decimal;
  /** Share of the line quantity that has a cost, 0 to 1. */
  coverage: Prisma.Decimal;
};
