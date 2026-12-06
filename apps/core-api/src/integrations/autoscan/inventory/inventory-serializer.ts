import { Prisma } from '@prisma/client';
import { serializeLineArticle } from '../orders/order-serializer.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import type { CountLineView, CountView } from './inventory-view.js';

const quantity = (value: Prisma.Decimal): string => value.toFixed(3);
const ZERO = new Prisma.Decimal(0);

/** The contract's date text: the count's day. */
const day = (date: Date): string => date.toISOString().slice(0, 10);

/** `LineItem`, then `ArticleLineItem`'s `Article`, then the inventory line's own fields in WSDL order. */
function lineFields(line: CountLineView): string[] {
  return [
    serializeField('TargetQuantity', quantity(line.target)),
    serializeField('ActualQuantity', quantity(line.counted ?? ZERO)),
    serializeField('QuantityPerUnit', '1'),
    serializeField('Unit', line.unit),
    // The bins are left out: they would show booked stock to a blind counter.
    serializeLineArticle(line, []),
    serializeField('Id', line.id),
    serializeField('StorageCode', line.storageCode),
    serializeField('DescriptiveStorageCode', line.storageCode),
    serializeField('StorageName', line.storageName),
    serializeField('IsAcquired', String(line.counted !== null)),
    serializeField('AdditionalInfo', ''),
  ];
}

/** WSDL `InventoryAcquisitionLineItem` under the element name the operation uses (`LineItem`, ...). */
export const serializeCountLine = (name: string, line: CountLineView): string =>
  serializeGroup(name, lineFields(line));

/** WSDL `InventoryAcquisition` with its lines. */
export function serializeCount(count: CountView): string {
  return serializeGroup('InventoryAcquisition', [
    serializeField('Id', count.id),
    serializeField('Number', count.number),
    serializeField('DescriptiveNumber', count.number),
    serializeField('Description', count.description),
    serializeField('AcquisitionDate', day(count.effectiveDate)),
    serializeField('PersonTakingInventory', ''),
    serializeField('SupportsInit', 'true'),
    serializeField('SupportsAddLineItem', 'true'),
    serializeGroup(
      'InventoryAcquisitionLineItems',
      count.lines.map((line) =>
        serializeGroup('InventoryAcquisitionLineItem', lineFields(line)),
      ),
    ),
  ]);
}

/** WSDL `InventoryAcquisitionSummary`: the totals over the count's lines. */
export function serializeCountSummary(count: CountView): string {
  const units = new Set(count.lines.map((line) => line.unit));
  const total = (pick: (line: CountLineView) => Prisma.Decimal) =>
    count.lines.reduce((sum, line) => sum.add(pick(line)), ZERO);
  return serializeGroup('InventoryAcquisitionSummary', [
    serializeField('Number', count.number),
    serializeField('DescriptiveNumber', count.number),
    serializeField('Description', count.description),
    serializeField('AcquisitionDate', day(count.effectiveDate)),
    serializeField('PersonTakingInventory', ''),
    serializeField('ActualQuantity', quantity(total((l) => l.counted ?? ZERO))),
    serializeField('TargetQuantity', quantity(total((l) => l.target))),
    serializeField('Unit', units.size === 1 ? [...units][0] : ''),
  ]);
}
