import type { Prisma } from '@prisma/client';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { stringList } from '../depot/depot-input.js';
import { readQuantity } from '../orders/order-input.js';
import { readString } from '../soap/soap-xml.js';
import { storingRefusal } from './storing-errors.js';

/** One entry of `PutArticleIntoStorageItems`: the line, the bin and the quantity. */
export type PutAwayEntry = {
  lineId: string;
  storageCode: string;
  quantity: Prisma.Decimal;
};

/** A put-away quantity: positive, `.` or `,` as separator; anything else is a type-1 refusal. */
export function readStoringQuantity(
  request: Record<string, unknown>,
): Prisma.Decimal {
  const value = readQuantity(request, 'Quantity', () =>
    storingRefusal('INVALID_QUANTITY'),
  );
  if (value.lte(0)) {
    throw storingRefusal('INVALID_QUANTITY');
  }
  return value;
}

const isNode = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The repeated `PutArticleIntoStorageItem` children: one item, a list or an empty element. */
export function readPutAwayEntries(
  request: Record<string, unknown>,
): PutAwayEntry[] {
  const group = request['PutArticleIntoStorageItems'];
  const raw = isNode(group) ? group['PutArticleIntoStorageItem'] : undefined;
  const items = (
    Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  ).filter(isNode);
  if (items.length === 0) {
    throw new BadRequestError('PutArticleIntoStorageItems is required');
  }
  return items.map((item) => {
    const lineId =
      readString(item, 'ArticleStoringLineItemId')?.trim() ??
      stringList(item, 'ArticleStoringLineItemIds')[0];
    const storageCode = readString(item, 'StorageCode')?.trim();
    if (!lineId || !storageCode) {
      throw new BadRequestError(
        'ArticleStoringLineItemId and StorageCode are required',
      );
    }
    return { lineId, storageCode, quantity: readStoringQuantity(item) };
  });
}
