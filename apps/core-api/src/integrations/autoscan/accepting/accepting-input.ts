import { Prisma } from '@prisma/client';
import { readString } from '../soap/soap-xml.js';
import { acceptingRefusal } from './accepting-errors.js';

/**
 * The contract's `QuantityDifference`: a signed decimal with `.` or `,` as separator. Zero or text is a type-1
 * refusal; the sign is judged by the caller (a negative difference is a correction).
 */
export function readDifference(
  request: Record<string, unknown>,
): Prisma.Decimal {
  const text = readString(request, 'QuantityDifference')
    ?.trim()
    .replace(',', '.');
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) {
    throw acceptingRefusal('INVALID_QUANTITY');
  }
  const value = new Prisma.Decimal(text).toDecimalPlaces(3);
  if (value.isZero()) {
    throw acceptingRefusal('INVALID_QUANTITY');
  }
  return value;
}
