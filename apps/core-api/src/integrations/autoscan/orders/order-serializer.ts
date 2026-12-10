import { Prisma } from '@prisma/client';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { salesContractNumber, workshopContractNumber } from './order-number.js';
import type {
  OrderJobView,
  OrderLineView,
  OrderStorageView,
  OrderView,
} from './order-view.js';

/** Contract quantities are decimals with the 3 places of `Decimal(10,3)`. */
const quantity = (value: Prisma.Decimal): string => value.toFixed(3);

/** Localized notice texts, resolved by the handler from the linked user's language. */
export type OrderTexts = {
  noticeTitle(article: string): string;
  noticeDetails(quantity: string, unit: string): string;
  summaryTitle(): string;
  shortTitle(article: string): string;
  shortDetails(quantity: string, unit: string): string;
  shortSummary(): string;
};

/** The contract `Number` of an order: `S:` or `W:` plus its number (ADR-0044 section 10). */
const contractNumber = (order: OrderView): string =>
  order.kind === 'sales'
    ? salesContractNumber(order.orderNumber)
    : workshopContractNumber(order.orderNumber);

const job = (view: OrderJobView) =>
  serializeGroup('CustomerOrderJob', [
    serializeField('Number', view.id),
    serializeField('DescriptiveNumber', String(view.sequence)),
    serializeField('Name', view.title),
  ]);

/** `LineItem` then `CustomerOrderLineItem` fields in WSDL order. */
function lineItemFields(order: OrderView, line: OrderLineView): string[] {
  const jobView = order.jobs.find((j) => j.id === line.jobId);
  return [
    serializeField('TargetQuantity', quantity(line.target)),
    serializeField('ActualQuantity', quantity(line.actual)),
    serializeField('QuantityPerUnit', '1'),
    serializeField('Unit', line.unit),
    serializeField('Id', line.id),
    serializeField('Number', line.sku),
    // A line without a job (sales and branch orders) sends no CustomerOrderJob: autoscan reads an empty element as a
    // job and rejects its missing Number.
    jobView ? job(jobView) : '',
    serializeField('ReferenceNumber', ''),
    serializeField('AdditionalInfo', ''),
  ];
}

/**
 * `UpdateCustomerOrderLineItem`'s `LineItem`. The WSDL types it as the abstract `CustomerOrderLineItem`; autoscan only maps
 * the concrete subtypes, so the element names its type with `xsi:type` and carries the full article line.
 */
export function serializeLineItem(
  order: OrderView,
  line: OrderLineView,
): string {
  return `<LineItem xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="CustomerOrderArticleLineItem">${articleLineFields(order, line).join('')}</LineItem>`;
}

/** WSDL `LineItemStorageInfo`: a bin with the quantity that can be taken from it. */
const storageInfo = (s: OrderStorageView, unit: string) =>
  serializeGroup('LineItemStorageInfo', [
    serializeField('Code', s.code),
    serializeField('DescriptiveCode', s.code),
    serializeField('Name', s.name),
    serializeField('Quantity', quantity(s.quantity)),
    serializeField('Unit', unit),
  ]);

/** The article fields of a line item's `LineItemArticleInfo`. */
export type LineArticle = {
  sku: string;
  externalArticleId: string | null;
  name: string;
  unit: string;
  ean: string | null;
  oemNumbers: string[];
};

/** `ArticleBase` of a line's article, then the bins it can be taken from (`LineItemArticleInfo`). */
export function serializeLineArticle(
  line: LineArticle,
  actualStorages: readonly string[],
  targetStorageCodes: readonly string[] = [],
): string {
  const codes = [line.ean, ...line.oemNumbers, line.sku].filter(
    (c): c is string => !!c,
  );
  return serializeGroup('Article', [
    serializeField('Number', line.sku),
    serializeField('DescriptiveNumber', line.externalArticleId ?? line.sku),
    serializeField('ManufacturerArticleNumber', line.oemNumbers[0] ?? ''),
    serializeField('Name', line.name),
    serializeField('MakeCode', ''),
    serializeField('Unit', line.unit),
    serializeGroup(
      'Codes',
      [...new Set(codes)].map((value) =>
        serializeGroup('Code', [
          serializeField('Value', value),
          serializeField('QuantityPerUnit', '1'),
        ]),
      ),
    ),
    serializeGroup('CustomerOrderReservations', []),
    serializeGroup(
      'TargetStorageCodes',
      targetStorageCodes.map((code) => serializeField('string', code)),
    ),
    // No LotTracking element: autoscan treats any LotTracking (even ExpirationDateMode None) as a lot-tracked article.
    serializeGroup('Images', []),
    serializeGroup('ActualStorages', actualStorages),
  ]);
}

function articleLineItem(order: OrderView, line: OrderLineView): string {
  return serializeGroup(
    'CustomerOrderArticleLineItem',
    articleLineFields(order, line),
  );
}

/** `CustomerOrderArticleLineItem` fields in WSDL order. */
function articleLineFields(order: OrderView, line: OrderLineView): string[] {
  return [
    ...lineItemFields(order, line),
    serializeGroup(
      'ActualStorageCodes',
      line.actualStorageCodes.map((code) => serializeField('string', code)),
    ),
    serializeGroup(
      'StoragesToPickFrom',
      line.storages.map((s) => storageInfo(s, line.unit)),
    ),
    serializeLineArticle(
      line,
      line.storages.map((s) => storageInfo(s, line.unit)),
    ),
  ];
}

/** Lines whose reservation waits for a requisition: shown, not issuable. */
const waiting = (order: OrderView) =>
  order.lines.filter((line) => line.awaiting.gt(0));

/** Lines of a started sales order that are not fully picked yet. */
const short = (order: OrderView) =>
  order.kind === 'sales' && order.status === 'IN_PROGRESS'
    ? order.lines.filter((line) => line.actual.lt(line.target))
    : [];

function notices(order: OrderView, texts: OrderTexts): string {
  const waitingNotices = waiting(order).map((line) =>
    serializeGroup('DocumentNotice', [
      serializeField('Priority', 'Warning'),
      serializeField('Title', texts.noticeTitle(line.name)),
      serializeField(
        'Details',
        texts.noticeDetails(quantity(line.awaiting), line.unit),
      ),
    ]),
  );
  const shortNotices = short(order).map((line) =>
    serializeGroup('DocumentNotice', [
      serializeField('Priority', 'Warning'),
      serializeField('Title', texts.shortTitle(line.name)),
      serializeField(
        'Details',
        texts.shortDetails(quantity(line.target.sub(line.actual)), line.unit),
      ),
    ]),
  );
  return serializeGroup('Notices', [...waitingNotices, ...shortNotices]);
}

/** WSDL `CustomerOrder`. Labour lines are not sent (ADR-0044 section 10). */
export function serializeCustomerOrder(
  order: OrderView,
  texts: OrderTexts,
): string {
  return serializeGroup('CustomerOrder', [
    serializeField('Id', order.id),
    serializeField('Number', contractNumber(order)),
    serializeField('DescriptiveNumber', order.orderNumber),
    serializeField('CustomerName', order.customerName),
    serializeField('OrderDate', order.createdAt.toISOString()),
    serializeGroup(
      'CustomerOrderArticleLineItems',
      order.lines.map((line) => articleLineItem(order, line)),
    ),
    serializeGroup('CustomerOrderLaborLineItems', []),
    serializeGroup('CustomerOrderJobs', order.jobs.map(job)),
    serializeField('RequiresArticleAddingConfirmation', 'false'),
    serializeGroup('AttributeFields', []),
    notices(order, texts),
  ]);
}

const noticeSummary = (title: string) =>
  serializeGroup('NoticeSummary', [
    serializeField('Priority', 'Warning'),
    serializeField('Title', title),
  ]);

/** WSDL `CustomerOrderSummary` of one order. */
export function serializeSummary(order: OrderView, texts: OrderTexts): string {
  const units = new Set(order.lines.map((line) => line.unit));
  const total = (pick: (line: OrderLineView) => Prisma.Decimal) =>
    order.lines.reduce(
      (sum, line) => sum.add(pick(line)),
      new Prisma.Decimal(0),
    );
  return serializeGroup('CustomerOrderSummary', [
    serializeField('Number', contractNumber(order)),
    serializeField('DescriptiveNumber', order.orderNumber),
    serializeField('CustomerName', order.customerName),
    serializeField('OrderDate', order.createdAt.toISOString()),
    serializeField('ActualQuantity', quantity(total((l) => l.actual))),
    serializeField('TargetQuantity', quantity(total((l) => l.target))),
    serializeField('Unit', units.size === 1 ? [...units][0] : ''),
    ...(waiting(order).length > 0
      ? [noticeSummary(texts.summaryTitle())]
      : short(order).length > 0
        ? [noticeSummary(texts.shortSummary())]
        : []),
  ]);
}
