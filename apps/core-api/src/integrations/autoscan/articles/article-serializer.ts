import { Prisma } from '@prisma/client';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { workshopContractNumber } from '../orders/order-number.js';
import type {
  ScannerArticle,
  ScannerArticleView,
  ScannerStockRow,
} from './scanner-article-read.service.js';

/** Contract quantities are decimals with the 3 places of `Decimal(10,3)`. */
const quantity = (value: Prisma.Decimal): string => value.toFixed(3);

const transferable = (row: ScannerStockRow) => row.onHand.minus(row.reserved);

/** `ArticleBase` fields in WSDL order: `Number` is the sku, `Codes` holds ean, every OEM number and the sku. */
function articleBase(article: ScannerArticle): string[] {
  const codes = [article.ean, ...article.oemNumbers, article.sku].filter(
    (c): c is string => !!c,
  );
  return [
    serializeField('Number', article.sku),
    serializeField(
      'DescriptiveNumber',
      article.externalArticleId ?? article.sku,
    ),
    serializeField('ManufacturerArticleNumber', article.oemNumbers[0] ?? ''),
    serializeField('Name', article.name),
    serializeField('MakeCode', ''),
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

function storage(row: ScannerStockRow, unit: string): string {
  return serializeGroup('Storage', [
    serializeField('Code', row.storageCode),
    serializeField('DescriptiveCode', row.storageCode),
    serializeField('Name', row.storageName),
    serializeField('Quantity', quantity(row.onHand)),
    serializeField('Unit', unit),
    serializeField('TransferableQuantity', quantity(transferable(row))),
    serializeGroup('Lots', []),
  ]);
}

/** WSDL `Article`: `ArticleBase`, then `AvailableQuantity`, `ActualStorages`, `AttributeFields`. */
export function serializeArticleWithStock(view: ScannerArticleView): string {
  const available = view.storages.reduce(
    (sum, row) => sum.plus(transferable(row)),
    new Prisma.Decimal(0),
  );
  return serializeGroup('Article', [
    ...articleBase(view),
    serializeGroup(
      'CustomerOrderReservations',
      view.reservations.map((r, index) =>
        serializeGroup('CustomerOrderReservation', [
          serializeField(
            'CustomerOrderNumber',
            workshopContractNumber(r.orderNumber),
          ),
          serializeField('CustomerName', r.customerName),
          serializeField('Quantity', quantity(r.quantity)),
          serializeField('Unit', view.unit),
          serializeField('AdditionalInfo', ''),
          serializeField('FulfillmentOrder', String(index)),
        ]),
      ),
    ),
    // The default bin arrives with AS-1e; until then no target is suggested.
    serializeGroup('TargetStorageCodes', []),
    serializeGroup('LotTracking', [
      serializeField('ExpirationDateMode', 'None'),
    ]),
    serializeGroup('Images', []),
    serializeField('AvailableQuantity', quantity(available)),
    serializeGroup(
      'ActualStorages',
      view.storages.map((row) => storage(row, view.unit)),
    ),
    serializeGroup('AttributeFields', []),
  ]);
}

/** WSDL `ArticleInfo` of `GetStorageInfo`: the article's on-hand quantity in that storage. */
export function serializeStorageArticle(
  article: ScannerArticle,
  stock: ScannerStockRow,
): string {
  return serializeGroup('ArticleInfo', [
    serializeField('Number', article.sku),
    serializeField(
      'DescriptiveNumber',
      article.externalArticleId ?? article.sku,
    ),
    serializeField('Name', article.name),
    serializeField('Quantity', quantity(stock.onHand)),
    serializeField('Unit', article.unit),
  ]);
}

/** WSDL `StorageInfo`. */
export function serializeStorageInfo(
  storage: { code: string; name: string },
  articles: string[],
): string {
  return serializeGroup('StorageInfo', [
    serializeField('Code', storage.code),
    serializeField('DescriptiveCode', storage.code),
    serializeField('Name', storage.name),
    serializeGroup('ArticleInfos', articles),
  ]);
}
