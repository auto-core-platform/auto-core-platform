import { Prisma } from '@prisma/client';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import type {
  ScannerArticle,
  ScannerArticleView,
  ScannerStockRow,
} from './scanner-article-read.service.js';

/** Contract quantities are decimals with the 3 places of `Decimal(10,3)`. */
export const quantity = (value: Prisma.Decimal): string => value.toFixed(3);

const transferable = (row: ScannerStockRow) => row.onHand.minus(row.reserved);

/** `Article` without stock: `Number` is the sku, `Codes` holds ean, every OEM number and the sku. */
export function serializeArticleIdentity(article: ScannerArticle): string[] {
  const codes = [article.ean, ...article.oemNumbers, article.sku].filter(
    (c): c is string => !!c,
  );
  return [
    serializeField('Number', article.sku),
    serializeField(
      'DescriptiveNumber',
      article.externalArticleId ?? article.sku,
    ),
    serializeField('Name', article.name),
    serializeField('Unit', article.unit),
    serializeGroup(
      'Codes',
      [...new Set(codes)].map((value) =>
        serializeGroup('Code', [
          serializeField('Value', value),
          serializeField('QuantityPerUnit', '1'),
        ]),
      ),
    ),
  ];
}

export function serializeArticleWithStock(view: ScannerArticleView): string {
  const available = view.storages.reduce(
    (sum, row) => sum.plus(transferable(row)),
    new Prisma.Decimal(0),
  );
  return serializeGroup('Article', [
    ...serializeArticleIdentity(view),
    serializeField('AvailableQuantity', quantity(available)),
    serializeGroup(
      'ActualStorages',
      view.storages.map((row) =>
        serializeGroup('ActualStorage', [
          serializeField('StorageCode', row.storageCode),
          serializeField('Quantity', quantity(row.onHand)),
          serializeField('TransferableQuantity', quantity(transferable(row))),
        ]),
      ),
    ),
    // The default bin arrives with AS-1e; until then no target is suggested.
    serializeGroup('TargetStorageCodes', []),
    serializeGroup(
      'CustomerOrderReservations',
      view.reservations.map((r) =>
        serializeGroup('CustomerOrderReservation', [
          serializeField('CustomerOrderNumber', `W:${r.orderNumber}`),
          serializeField('CustomerName', r.customerName),
          serializeField('Quantity', quantity(r.quantity)),
        ]),
      ),
    ),
  ]);
}

export function serializeStorageArticle(
  article: ScannerArticle,
  stock: ScannerStockRow,
): string {
  return serializeGroup('ArticleStock', [
    serializeGroup('Article', serializeArticleIdentity(article)),
    serializeField('Quantity', quantity(stock.onHand)),
    serializeField('TransferableQuantity', quantity(transferable(stock))),
  ]);
}
