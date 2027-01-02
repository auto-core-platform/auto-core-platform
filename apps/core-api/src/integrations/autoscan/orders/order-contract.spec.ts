import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  expectConforms,
  resultOf,
} from '../soap/contract-conformance.spec.support.js';
import { serializeResult } from '../soap/soap-response.js';
import {
  serializeCustomerOrder,
  serializeLineItem,
  serializeSummary,
  type OrderTexts,
} from './order-serializer.js';
import type { OrderLineView, OrderView } from './order-view.js';

const D = (value: number) => new Prisma.Decimal(value);
const base = { statusCode: '0', message: 'OK', displayMessage: '' };

const texts: OrderTexts = {
  noticeTitle: (article) => `Not received: ${article}`,
  noticeDetails: (quantity, unit) => `${quantity} ${unit} on order`,
  summaryTitle: () => 'Parts not received',
  shortTitle: (article) => `Not complete: ${article}`,
  shortDetails: (quantity, unit) => `${quantity} ${unit} missing`,
  shortSummary: () => 'Parts missing',
};

const line = (overrides: Partial<OrderLineView> = {}): OrderLineView => ({
  id: 'line-1',
  jobId: 'task-1',
  sku: 'SKU-1',
  externalArticleId: null,
  name: 'Oil filter & <seal>',
  unit: 'pcs',
  ean: '4012345678901',
  oemNumbers: ['OEM-1'],
  target: D(4),
  actual: D(2),
  issuable: D(2),
  awaiting: D(0),
  storages: [{ code: 'BIN-1', name: 'Bin 1', quantity: D(5) }],
  actualStorageCodes: ['TOTE-001'],
  ...overrides,
});

const order = (lines: OrderLineView[]): OrderView => ({
  kind: 'workshop',
  id: 'order-1',
  orderNumber: 'WO-2026-0001',
  status: 'IN_PROGRESS',
  customerName: 'Erika Werkstatt',
  createdAt: new Date('2026-01-02T03:04:05Z'),
  stagingLocationId: 'tote-1',
  jobs: [{ id: 'task-1', sequence: 1, title: 'Inspection' }],
  lines,
});

describe('customer order responses conform to the WSDL types (AUT-1201)', () => {
  it.each(['GetCustomerOrder', 'InitCustomerOrder'] as const)(
    '%s with an issuable and a waiting line',
    (operation) => {
      const xml = serializeResult(operation, base, [
        serializeCustomerOrder(
          order([
            line(),
            line({
              id: 'line-2',
              sku: 'SKU-2',
              actual: D(0),
              issuable: D(0),
              awaiting: D(2),
              storages: [],
              actualStorageCodes: [],
            }),
          ]),
          texts,
        ),
      ]);

      const result = resultOf(xml, operation);
      expectConforms(result, `${operation}Response`);
      expect(xml).toContain('<Number>W:WO-2026-0001</Number>');
      expect(xml).toContain(
        '<DescriptiveNumber>WO-2026-0001</DescriptiveNumber>',
      );
      expect(xml).toContain('Oil filter &amp; &lt;seal&gt;');
      expect(xml).toContain('<Priority>Warning</Priority>');
      expect(xml).toContain('<ActualQuantity>2.000</ActualQuantity>');
    },
  );

  it('a started sales order with a short line conforms and carries S: numbers and notices', () => {
    const sales: OrderView = {
      ...order([
        line({
          jobId: '',
          actual: D(1),
          target: D(3),
          actualStorageCodes: ['KOM'],
        }),
      ]),
      kind: 'sales',
      orderNumber: 'SO-2026-0007',
      status: 'IN_PROGRESS',
      stagingLocationId: null,
      jobs: [],
    };
    const xml = serializeResult('GetCustomerOrder', base, [
      serializeCustomerOrder(sales, texts),
    ]);
    const summaries = serializeResult('GetCustomerOrderSummaries', base, [
      '<Type>PartSalesOrder</Type>',
      '<DescriptiveType>Sales order</DescriptiveType>',
      `<CustomerOrderSummaries>${serializeSummary(sales, texts)}</CustomerOrderSummaries>`,
    ]);

    expectConforms(
      resultOf(xml, 'GetCustomerOrder'),
      'GetCustomerOrderResponse',
    );
    expectConforms(
      resultOf(summaries, 'GetCustomerOrderSummaries'),
      'GetCustomerOrderSummariesResponse',
    );
    expect(xml).toContain('<Number>S:SO-2026-0007</Number>');
    expect(xml).toContain(
      '<DescriptiveNumber>SO-2026-0007</DescriptiveNumber>',
    );
    expect(xml).toContain('<string>KOM</string>');
    // A job-less line sends no CustomerOrderJob: autoscan rejects an empty one for its missing Number.
    expect(xml).not.toContain('<CustomerOrderJob>');
    expect(xml).toContain(
      '<Title>Not complete: Oil filter &amp; &lt;seal&gt;</Title>',
    );
    expect(xml).toContain('<Details>2.000 pcs missing</Details>');
    expect(summaries).toContain('<Title>Parts missing</Title>');
  });

  it('a confirmed sales order shows no notice before it is started', () => {
    const sales: OrderView = {
      ...order([line({ actual: D(0) })]),
      kind: 'sales',
      status: 'CONFIRMED',
    };

    const xml = serializeResult('GetCustomerOrder', base, [
      serializeCustomerOrder(sales, texts),
    ]);

    expect(xml).not.toContain('<DocumentNotice>');
  });

  it('GetCustomerOrder without lines is an empty order', () => {
    const xml = serializeResult('GetCustomerOrder', base, [
      serializeCustomerOrder(order([]), texts),
    ]);

    expectConforms(
      resultOf(xml, 'GetCustomerOrder'),
      'GetCustomerOrderResponse',
    );
  });

  it('UpdateCustomerOrderLineItem returns the line typed as an article line', () => {
    const view = order([line()]);
    const xml = serializeResult('UpdateCustomerOrderLineItem', base, [
      serializeLineItem(view, view.lines[0]),
      '<RelatedLineItems></RelatedLineItems>',
    ]);

    // autoscan maps only the concrete subtypes of the abstract CustomerOrderLineItem.
    expect(xml).toContain(
      '<LineItem xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="CustomerOrderArticleLineItem">',
    );
    const result = resultOf(xml, 'UpdateCustomerOrderLineItem') as {
      LineItem: unknown;
    };
    expectConforms(result.LineItem, 'CustomerOrderArticleLineItem');
  });

  it('GetCustomerOrderSummaries with and without a notice summary', () => {
    const xml = serializeResult('GetCustomerOrderSummaries', base, [
      '<Type>ServiceOrder</Type>',
      '<DescriptiveType>Workshop order</DescriptiveType>',
      `<CustomerOrderSummaries>${serializeSummary(order([line()]), texts)}${serializeSummary(
        order([line({ awaiting: D(1) })]),
        texts,
      )}</CustomerOrderSummaries>`,
    ]);

    expectConforms(
      resultOf(xml, 'GetCustomerOrderSummaries'),
      'GetCustomerOrderSummariesResponse',
    );
    expect(xml.match(/<NoticeSummary>/g)).toHaveLength(1);
  });

  it.each(['DeliverAllCustomerOrderLineItems', 'FinishCustomerOrder'] as const)(
    '%s carries the response base only',
    (operation) => {
      const xml = serializeResult(operation, base);

      expectConforms(resultOf(xml, operation), `${operation}Response`);
    },
  );
});
