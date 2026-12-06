import { Prisma } from '@prisma/client';
import { readQuantity } from '../orders/order-input.js';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { readString } from '../soap/soap-xml.js';
import { inventoryRefusal } from './inventory-errors.js';

/** `Decimal(10,3)` holds below 10 million. */
const MAX_COUNT = new Prisma.Decimal(10_000_000);

/** The absolute count of a line: a number of at least 0 that fits the column. */
export function readCount(
  request: Record<string, unknown>,
  key: string,
): Prisma.Decimal {
  const count = readQuantity(request, key, () =>
    inventoryRefusal('INVALID_QUANTITY'),
  );
  if (count.gte(MAX_COUNT)) {
    throw inventoryRefusal('INVALID_QUANTITY');
  }
  return count;
}

/** A required, non-empty request field. */
export function readRequired(
  request: Record<string, unknown>,
  key: string,
): string {
  const value = readString(request, key)?.trim();
  if (!value) {
    throw new BadRequestError(`${key} is required`);
  }
  return value;
}
