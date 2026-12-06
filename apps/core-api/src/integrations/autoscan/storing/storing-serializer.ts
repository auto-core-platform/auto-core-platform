import { Prisma } from '@prisma/client';
import { serializeLineArticle } from '../orders/order-serializer.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import type { StoringLineView, StoringView } from './storing-view.js';

/** Contract quantities are decimals with the 3 places of `Decimal(10,3)`. */
const quantity = (value: Prisma.Decimal): string => value.toFixed(3);

/** Localized texts of the duplicate hint, resolved by the handler from the linked user's language. */
export type StoringTexts = {
  duplicateTitle(article: string): string;
  duplicateText(minutes: number): string;
};

/** WSDL `LineItemStorageInfo`: the suggested bin. The quantity is what is still open to put there. */
const suggestion = (
  line: StoringLineView,
  bin: { code: string; name: string },
) =>
  serializeGroup('LineItemStorageInfo', [
    serializeField('Code', bin.code),
    serializeField('DescriptiveCode', bin.code),
    serializeField('Name', bin.name),
    serializeField('Quantity', quantity(line.target.sub(line.actual))),
    serializeField('Unit', line.unit),
  ]);

/** `LineItem` fields, the article and the storing line's own fields in WSDL order. */
export function serializeStoringLine(
  name: string,
  line: StoringLineView,
  texts: StoringTexts,
): string {
  const bin = line.defaultBin;
  return serializeGroup(name, [
    serializeField('TargetQuantity', quantity(line.target)),
    serializeField('ActualQuantity', quantity(line.actual)),
    serializeField('QuantityPerUnit', '1'),
    serializeField('Unit', line.unit),
    serializeLineArticle(line, [], bin ? [bin.code] : []),
    serializeField('Id', line.id),
    serializeField('ReferenceNumber', ''),
    serializeGroup('StoragesToPut', bin ? [suggestion(line, bin)] : []),
    serializeField(
      'AdditionalInfo',
      line.duplicateMinutes === null
        ? ''
        : texts.duplicateText(line.duplicateMinutes),
    ),
  ]);
}

/** WSDL `ArticleStoringContainer`: one purchase order with its put-away lines. */
export function serializeStoringContainer(
  view: StoringView,
  texts: StoringTexts,
): string {
  const warnings = view.lines
    .filter((line) => line.duplicateMinutes !== null)
    .map((line) =>
      serializeGroup('DocumentNotice', [
        serializeField('Priority', 'Warning'),
        serializeField('Title', texts.duplicateTitle(line.name)),
        serializeField(
          'Details',
          texts.duplicateText(line.duplicateMinutes ?? 0),
        ),
      ]),
    );
  return serializeGroup('ArticleStoringContainer', [
    serializeField('Id', view.id),
    serializeField('Number', view.number),
    serializeField('DescriptiveNumber', view.number),
    serializeField('VendorName', view.vendorName),
    serializeField('Description', ''),
    serializeGroup(
      'ArticleStoringLineItems',
      view.lines.map((line) =>
        serializeStoringLine('ArticleStoringLineItem', line, texts),
      ),
    ),
    serializeGroup('Notices', warnings),
  ]);
}
