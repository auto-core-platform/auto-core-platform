import { Prisma } from '@prisma/client';
import { serializeLineArticle } from '../orders/order-serializer.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import type { AcceptingLineView, AcceptingView } from './accepting-view.js';

/** Contract quantities are decimals with the 3 places of `Decimal(10,3)`. */
const quantity = (value: Prisma.Decimal): string => value.toFixed(3);
const ZERO = new Prisma.Decimal(0);

/** Localized texts of notices and hints, resolved by the handler from the linked user's language. */
export type AcceptingTexts = {
  reservedTitle(article: string, order: string): string;
  reservedDetails(): string;
  duplicateTitle(article: string): string;
  duplicateText(minutes: number): string;
  summaryReserved(): string;
  summaryDuplicate(): string;
};

/** `LineItem`, `ArticleLineItem`'s `Article`, then the accepting line's own fields in WSDL order. */
function lineFields(line: AcceptingLineView, texts: AcceptingTexts): string[] {
  return [
    serializeField('TargetQuantity', quantity(line.target)),
    serializeField('ActualQuantity', quantity(line.actual)),
    serializeField('QuantityPerUnit', '1'),
    serializeField('Unit', line.unit),
    serializeLineArticle(line, []),
    serializeField('Id', line.id),
    serializeField('ReferenceNumber', ''),
    serializeField('DeliveryType', ''),
    serializeField(
      'AdditionalInfo',
      line.duplicateMinutes === null
        ? ''
        : texts.duplicateText(line.duplicateMinutes),
    ),
    serializeField('SortValue', ''),
    serializeGroup('StoragesToPut', []),
    serializeField('HasTargetQuantity', 'true'),
  ];
}

/** WSDL `ArticleAcceptingLineItem` under the element name the operation uses (`LineItem`, ...). */
export const serializeAcceptingLine = (
  name: string,
  line: AcceptingLineView,
  texts: AcceptingTexts,
): string => serializeGroup(name, lineFields(line, texts));

/** WSDL `AcceptingRecord`: the line's absolute received total, never the delta. */
export const serializeAcceptingRecord = (line: AcceptingLineView): string =>
  serializeGroup('AcceptingRecord', [
    serializeField('LineItemId', line.id),
    serializeField('Quantity', quantity(line.actual)),
  ]);

const reserved = (view: AcceptingView) =>
  view.lines.filter((line) => line.reservedForOrder !== null);
const duplicates = (view: AcceptingView) =>
  view.lines.filter((line) => line.duplicateMinutes !== null);

function notices(view: AcceptingView, texts: AcceptingTexts): string {
  const warnings = duplicates(view).map((line) =>
    serializeGroup('DocumentNotice', [
      serializeField('Priority', 'Warning'),
      serializeField('Title', texts.duplicateTitle(line.name)),
      serializeField(
        'Details',
        texts.duplicateText(line.duplicateMinutes ?? 0),
      ),
    ]),
  );
  const infos = reserved(view).map((line) =>
    serializeGroup('DocumentNotice', [
      serializeField('Priority', 'Info'),
      serializeField(
        'Title',
        texts.reservedTitle(line.name, line.reservedForOrder ?? ''),
      ),
      serializeField('Details', texts.reservedDetails()),
    ]),
  );
  return serializeGroup('Notices', [...warnings, ...infos]);
}

/** WSDL `ArticleAcceptingContainer`: one purchase order with its lines. */
export function serializeAcceptingContainer(
  view: AcceptingView,
  texts: AcceptingTexts,
): string {
  return serializeGroup('ArticleAcceptingContainer', [
    serializeField('Id', view.id),
    serializeField('Number', view.number),
    serializeField('DescriptiveNumber', view.number),
    serializeGroup('Vendor', [
      serializeField('Number', view.vendorNumber),
      serializeField('Name', view.vendorName),
    ]),
    serializeField('VendorShipmentNumber', ''),
    serializeField('DeliveryDate', view.createdAt.toISOString()),
    serializeField('PostingDate', ''),
    serializeField('DocumentDate', ''),
    serializeGroup(
      'ArticleAcceptingLineItems',
      view.lines.map((line) =>
        serializeAcceptingLine('ArticleAcceptingLineItem', line, texts),
      ),
    ),
    serializeField('EnableAddingOfNewArticles', 'false'),
    serializeField('SortDirection', 'ASC'),
    serializeField('RequiresFinish', 'false'),
    notices(view, texts),
  ]);
}

/** WSDL `ArticleAcceptingContainerSummary`: the totals over the order's lines. */
export function serializeAcceptingSummary(
  view: AcceptingView,
  texts: AcceptingTexts,
): string {
  const units = new Set(view.lines.map((line) => line.unit));
  const actual = view.lines.reduce((sum, l) => sum.add(l.actual), ZERO);
  const target = view.lines.reduce((sum, l) => sum.add(l.target), ZERO);
  const notice =
    duplicates(view).length > 0
      ? { priority: 'Warning', title: texts.summaryDuplicate() }
      : reserved(view).length > 0
        ? { priority: 'Info', title: texts.summaryReserved() }
        : null;
  return serializeGroup('ArticleAcceptingContainerSummary', [
    serializeField('Number', view.number),
    serializeField('DescriptiveNumber', view.number),
    serializeField('VendorName', view.vendorName),
    serializeField('DeliveryDate', view.createdAt.toISOString()),
    serializeField('ActualQuantity', quantity(actual)),
    serializeField('TargetQuantity', quantity(target)),
    // Receipt and put-away are one step: everything received is stored.
    serializeField('StoredQuantity', quantity(actual)),
    serializeField('Unit', units.size === 1 ? [...units][0] : ''),
    ...(notice
      ? [
          serializeGroup('NoticeSummary', [
            serializeField('Priority', notice.priority),
            serializeField('Title', notice.title),
          ]),
        ]
      : []),
  ]);
}
