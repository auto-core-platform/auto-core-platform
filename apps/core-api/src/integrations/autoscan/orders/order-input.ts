import { Prisma } from '@prisma/client';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { readString } from '../soap/soap-xml.js';
import { orderRefusal } from './order-errors.js';

/** The contract's decimal as `Decimal(10,3)`: `.` or `,` as separator, never negative. */
export function readQuantity(
  request: Record<string, unknown>,
  key: string,
  invalid: () => Error = () => orderRefusal('INVALID_QUANTITY'),
): Prisma.Decimal {
  const text = readString(request, key)?.trim().replace(',', '.');
  if (!text || !/^\d+(\.\d+)?$/.test(text)) {
    throw invalid();
  }
  return new Prisma.Decimal(text).toDecimalPlaces(3);
}

/** Reads the first of two alternative fields (an id or a number); one of them is required. */
export function readReference(
  request: Record<string, unknown>,
  idKey: string,
  numberKey: string,
): { id?: string; number?: string } {
  const id = readString(request, idKey)?.trim();
  const number = readString(request, numberKey)?.trim();
  if (!id && !number) {
    throw new BadRequestError(`${idKey} or ${numberKey} is required`);
  }
  return { id: id || undefined, number: number || undefined };
}
