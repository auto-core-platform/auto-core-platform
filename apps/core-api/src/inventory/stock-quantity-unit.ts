import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Units counted in whole pieces. Other units (l, m, kg, ...) keep up to three decimals. */
const WHOLE_NUMBER_UNITS: ReadonlySet<string> = new Set([
  'pcs',
  'pc',
  'piece',
  'pieces',
  'stk',
  'stk.',
  'st',
  'st.',
  'stck',
  'ea',
  'stück',
  'stueck',
]);

function isWholeNumberUnit(unit: string | null | undefined): boolean {
  return WHOLE_NUMBER_UNITS.has((unit ?? 'pcs').trim().toLowerCase());
}

/**
 * Rejects fractional stock quantities for piece-counted items. Callers pass the
 * unit of an item they loaded with a tenant-scoped query.
 */
export function assertQuantityMatchesUnit(
  unit: string | null | undefined,
  quantity: number | string,
): void {
  if (!isWholeNumberUnit(unit)) return;
  if (new Prisma.Decimal(quantity.toString()).isInteger()) return;
  throw new BadRequestException({
    code: 'STOCK_QUANTITY_NOT_WHOLE',
    message: 'This item is counted in pieces; enter a whole number.',
  });
}
