import { serializeLineArticle } from '../orders/order-serializer.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import type { PickingLineView, PickingListView } from './picking-view.js';

/** Localized texts, resolved by the handler from the linked user's language. */
export type PickingTexts = {
  /** Localized `DescriptiveType` of `DepotOrder`. */
  type(): string;
  unit(): string;
  /** Readable list label: day kind, site-local date and tyre warehouse. */
  listName(list: PickingListView): string;
};

/** Contract quantities are decimals with 3 places. */
const quantity = (value: number): string => value.toFixed(3);

/** WSDL `PickingListSummary`: one dated list of one tyre warehouse, counted in whole sets. */
export function serializePickingSummary(
  list: PickingListView,
  texts: PickingTexts,
): string {
  return serializeGroup('PickingListSummary', [
    serializeField('Number', list.number),
    serializeField('DescriptiveNumber', texts.listName(list)),
    serializeField('Name', list.warehouseName),
    serializeField('CutOffDate', list.date),
    serializeField('ActualQuantity', quantity(list.picked)),
    serializeField('TargetQuantity', quantity(list.lines.length)),
    serializeField('Unit', texts.unit()),
  ]);
}

/** WSDL `LineItemStorageInfo` of the rack and bin the set is taken from: one whole set. */
const source = (line: PickingLineView, unit: string) =>
  serializeGroup('LineItemStorageInfo', [
    serializeField('Code', line.rackCode),
    serializeField(
      'DescriptiveCode',
      line.binLabel ? `${line.rackCode} / ${line.binLabel}` : line.rackCode,
    ),
    serializeField('Name', line.binLabel ?? line.rackName),
    serializeField('Quantity', quantity(1)),
    serializeField('Unit', unit),
  ]);

/** WSDL `PickingLineItem`: one whole set, identified by its set number and label code. */
export function serializePickingLine(
  line: PickingLineView,
  unit: string,
): string {
  const done = line.pickedAt !== null;
  return serializeGroup('PickingLineItem', [
    serializeField('TargetQuantity', quantity(1)),
    serializeField('ActualQuantity', quantity(done ? 1 : 0)),
    serializeField('QuantityPerUnit', '1'),
    serializeField('Unit', unit),
    serializeField('Id', line.id),
    serializeField('Number', line.setNumber),
    serializeLineArticle(
      {
        sku: line.setNumber,
        externalArticleId: line.setNumber,
        name: line.setLabel,
        unit,
        ean: null,
        oemNumbers: [],
      },
      [source(line, unit)],
    ),
    serializeField('ReferenceNumber', line.orderNumber),
    serializeField('AdditionalInfo', additionalInfo(line)),
    serializeGroup('StoragesToPickFrom', done ? [] : [source(line, unit)]),
    serializeField('IsPickingFinished', String(done)),
    serializeField('SuggestedStorageAid', ''),
    serializeGroup(
      'PickingRecords',
      line.pickedAt
        ? [
            serializeGroup('PickingRecord', [
              serializeField('Quantity', quantity(1)),
              serializeField('StorageAidCode', ''),
              serializeField('Timestamp', line.pickedAt),
              serializeField('UserId', ''),
            ]),
          ]
        : [],
    ),
  ]);
}

/** Vehicle registration, order number and appointment time: how staff recognise the set at the rack. */
const additionalInfo = (line: PickingLineView): string =>
  [line.plate, line.orderNumber, line.time].filter(Boolean).join(' · ');

/** WSDL `PickingList` with every line; bulk picking is off, so scans are the only way to pick. */
export function serializePickingList(
  list: PickingListView,
  texts: PickingTexts,
): string {
  const unit = texts.unit();
  return serializeGroup('PickingList', [
    serializeField('Id', list.number),
    serializeField('Number', list.number),
    serializeField('DescriptiveNumber', texts.listName(list)),
    serializeField('Name', list.warehouseName),
    serializeField('CutOffDate', list.date),
    serializeGroup(
      'PickingLineItems',
      list.lines.map((line) => serializePickingLine(line, unit)),
    ),
    serializeGroup('PickingGroups', []),
    serializeField('EnablePickAll', 'false'),
    serializeGroup('Notices', []),
  ]);
}
