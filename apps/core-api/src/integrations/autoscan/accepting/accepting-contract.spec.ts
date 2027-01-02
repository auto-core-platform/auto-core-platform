import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  expectConforms,
  resultOf,
} from '../soap/contract-conformance.spec.support.js';
import { serializeGroup, serializeResult } from '../soap/soap-response.js';
import {
  serializeAcceptingContainer,
  serializeAcceptingLine,
  serializeAcceptingRecord,
  serializeAcceptingSummary,
  type AcceptingTexts,
} from './accepting-serializer.js';
import type { AcceptingLineView, AcceptingView } from './accepting-view.js';

const D = (value: number) => new Prisma.Decimal(value);
const base = { statusCode: '0', message: 'OK', displayMessage: '' };

const texts: AcceptingTexts = {
  reservedTitle: (article, order) => `Reserved for ${order}: ${article}`,
  reservedDetails: () => 'Goes straight to the job tote.',
  duplicateTitle: (article) => `Possible duplicate: ${article}`,
  duplicateText: (minutes) => `Same booking ${minutes} min ago`,
  summaryReserved: () => 'Parts for workshop orders',
  summaryDuplicate: () => 'Possible duplicate',
};

const line = (
  overrides: Partial<AcceptingLineView> = {},
): AcceptingLineView => ({
  id: 'item-1',
  sku: 'SKU-1',
  externalArticleId: null,
  name: 'Oil filter & <seal>',
  unit: 'pcs',
  ean: '4012345678901',
  oemNumbers: ['OEM-1'],
  target: D(5),
  actual: D(2),
  reservedForOrder: null,
  duplicateMinutes: null,
  ...overrides,
});

const order = (lines: AcceptingLineView[]): AcceptingView => ({
  id: 'po-1',
  number: 'PO-2026-0001',
  status: 'PARTIAL',
  vendorNumber: 'V-1',
  vendorName: 'Parts & Co',
  createdAt: new Date('2026-01-02T03:04:05Z'),
  lines,
});

describe('article accepting responses conform to the WSDL types (AUT-1192)', () => {
  it('GetArticleAcceptingContainers with plain, reserved and duplicate lines', () => {
    const xml = serializeResult('GetArticleAcceptingContainers', base, [
      serializeGroup('ArticleAcceptingContainers', [
        serializeAcceptingContainer(
          order([
            line(),
            line({ id: 'item-2', reservedForOrder: 'WO-1' }),
            line({ id: 'item-3', duplicateMinutes: 2 }),
          ]),
          texts,
        ),
      ]),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleAcceptingContainers'),
      'GetArticleAcceptingContainersResponse',
    );
    expect(xml).toContain('<Number>PO-2026-0001</Number>');
    expect(xml).toContain('Oil filter &amp; &lt;seal&gt;');
    expect(xml).toContain('<EnableAddingOfNewArticles>false<');
    expect(xml).toContain('<RequiresFinish>false<');
    expect(xml).toContain('<HasTargetQuantity>true<');
    expect(xml).toContain('<Priority>Info</Priority>');
    expect(xml).toContain('<Priority>Warning</Priority>');
    expect(xml).toContain('<AdditionalInfo>Same booking 2 min ago<');
  });

  it('InitArticleAcceptingContainer of an order without lines', () => {
    const xml = serializeResult('InitArticleAcceptingContainer', base, [
      serializeAcceptingContainer(order([]), texts),
    ]);

    expectConforms(
      resultOf(xml, 'InitArticleAcceptingContainer'),
      'InitArticleAcceptingContainerResponse',
    );
  });

  it('GetArticleAcceptingContainerSummaries with and without a notice summary', () => {
    const xml = serializeResult('GetArticleAcceptingContainerSummaries', base, [
      serializeGroup('ArticleAcceptingContainerSummaries', [
        serializeAcceptingSummary(order([line()]), texts),
        serializeAcceptingSummary(
          order([line({ reservedForOrder: 'WO-1' })]),
          texts,
        ),
        serializeAcceptingSummary(
          order([line({ duplicateMinutes: 3 })]),
          texts,
        ),
      ]),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleAcceptingContainerSummaries'),
      'GetArticleAcceptingContainerSummariesResponse',
    );
    expect(xml.match(/<NoticeSummary>/g)).toHaveLength(2);
    expect(xml).toContain('<StoredQuantity>2.000</StoredQuantity>');
  });

  it('UpdateAcceptedArticleQuantity returns the line, its siblings and absolute records', () => {
    const touched = line();
    const xml = serializeResult('UpdateAcceptedArticleQuantity', base, [
      serializeAcceptingLine('LineItem', touched, texts),
      serializeGroup('ArticleAcceptingLineItems', [
        serializeAcceptingLine('ArticleAcceptingLineItem', touched, texts),
      ]),
      serializeGroup('AcceptingRecords', [serializeAcceptingRecord(touched)]),
    ]);

    expectConforms(
      resultOf(xml, 'UpdateAcceptedArticleQuantity'),
      'UpdateAcceptedArticleQuantityResponse',
    );
    expect(xml).toContain(
      '<AcceptingRecord><LineItemId>item-1</LineItemId><Quantity>2.000</Quantity></AcceptingRecord>',
    );
  });

  it('UpdateAcceptedArticleQuantityForLineItem returns the line and records', () => {
    const touched = line();
    const xml = serializeResult(
      'UpdateAcceptedArticleQuantityForLineItem',
      base,
      [
        serializeAcceptingLine('ArticleAcceptingLineItem', touched, texts),
        serializeGroup('RelatedLineItems', []),
        serializeGroup('AcceptingRecords', [serializeAcceptingRecord(touched)]),
      ],
    );

    expectConforms(
      resultOf(xml, 'UpdateAcceptedArticleQuantityForLineItem'),
      'UpdateAcceptedArticleQuantityForLineItemResponse',
    );
    // autoscan treats any LotTracking as a lot-tracked article and asks for a batch on receipt (AUT-2433).
    expect(xml).not.toContain('<LotTracking>');
  });

  it('FinishArticleAcceptingContainer carries the response base only', () => {
    const xml = serializeResult('FinishArticleAcceptingContainer', base);

    expectConforms(
      resultOf(xml, 'FinishArticleAcceptingContainer'),
      'FinishArticleAcceptingContainerResponse',
    );
  });
});
