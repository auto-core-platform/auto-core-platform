import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  expectConforms,
  resultOf,
} from '../soap/contract-conformance.spec.support.js';
import { serializeGroup, serializeResult } from '../soap/soap-response.js';
import {
  serializeStoringContainer,
  serializeStoringLine,
  serializeStoringSummary,
  type StoringTexts,
} from './storing-serializer.js';
import type {
  StoringLineView,
  StoringSummaryView,
  StoringView,
} from './storing-view.js';

const D = (value: number) => new Prisma.Decimal(value);
const base = { statusCode: '0', message: 'OK', displayMessage: '' };

const texts: StoringTexts = {
  duplicateTitle: (article) => `Possible duplicate: ${article}`,
  duplicateText: (minutes) => `Same booking ${minutes} min ago`,
};

const line = (overrides: Partial<StoringLineView> = {}): StoringLineView => ({
  id: 'putaway-1',
  sku: 'SKU-1',
  externalArticleId: null,
  name: 'Oil filter & <seal>',
  unit: 'pcs',
  ean: '4012345678901',
  oemNumbers: ['OEM-1'],
  target: D(4),
  actual: D(1),
  defaultBin: { code: 'R-12', name: 'Shelf 12' },
  duplicateMinutes: null,
  ...overrides,
});

const order = (lines: StoringLineView[]): StoringView => ({
  id: 'po-1',
  number: 'PO-2026-0001',
  vendorName: 'Parts & Co',
  lines,
});

describe('article storing responses conform to the WSDL types (AUT-1194)', () => {
  it('GetArticleStoringContainers with a suggested bin, without one and with a duplicate hint', () => {
    const xml = serializeResult('GetArticleStoringContainers', base, [
      serializeGroup('ArticleStoringContainers', [
        serializeStoringContainer(
          order([
            line(),
            line({ id: 'putaway-2', defaultBin: null }),
            line({ id: 'putaway-3', duplicateMinutes: 2 }),
          ]),
          texts,
        ),
      ]),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleStoringContainers'),
      'GetArticleStoringContainersResponse',
    );
    expect(xml).toContain('<Number>PO-2026-0001</Number>');
    expect(xml).toContain('Oil filter &amp; &lt;seal&gt;');
    expect(xml).toContain('<TargetQuantity>4.000</TargetQuantity>');
    expect(xml).toContain('<ActualQuantity>1.000</ActualQuantity>');
    // The default bin is the suggested target, with what is still open.
    expect(xml).toContain('<TargetStorageCodes><string>R-12</string>');
    expect(xml).toContain(
      '<StoragesToPut><LineItemStorageInfo><Code>R-12</Code>',
    );
    expect(xml).toContain('<Quantity>3.000</Quantity>');
    expect(xml).toContain('<Priority>Warning</Priority>');
    expect(xml).toContain('<AdditionalInfo>Same booking 2 min ago<');
  });

  it('GetArticleStoringContainers with an empty list', () => {
    const xml = serializeResult('GetArticleStoringContainers', base, [
      serializeGroup('ArticleStoringContainers', []),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleStoringContainers'),
      'GetArticleStoringContainersResponse',
    );
  });

  it('PutArticleIntoStorageForLineItem returns the line and its related lines', () => {
    const xml = serializeResult('PutArticleIntoStorageForLineItem', base, [
      serializeStoringLine('LineItem', line(), texts),
      serializeGroup('RelatedLineItems', [
        serializeStoringLine(
          'ArticleStoringLineItem',
          line({ id: 'putaway-2' }),
          texts,
        ),
      ]),
    ]);

    expectConforms(
      resultOf(xml, 'PutArticleIntoStorageForLineItem'),
      'PutArticleIntoStorageForLineItemResponse',
    );
    expect(xml).not.toContain('<LotTracking>');
  });

  it('PutArticlesIntoStorages carries the response base only', () => {
    const xml = serializeResult('PutArticlesIntoStorages', base);

    expectConforms(
      resultOf(xml, 'PutArticlesIntoStorages'),
      'PutArticlesIntoStoragesResponse',
    );
  });

  const summary = (
    overrides: Partial<StoringSummaryView> = {},
  ): StoringSummaryView => ({
    id: 'po-1',
    number: 'PO-2026-0001',
    date: '2026-12-10',
    stored: D(1),
    received: D(4),
    unit: 'pcs',
    ...overrides,
  });

  it('GetArticleStoringContainerSummaries with rows and with mixed units', () => {
    const xml = serializeResult('GetArticleStoringContainerSummaries', base, [
      serializeGroup('ArticleStoringContainerSummaries', [
        serializeStoringSummary(summary()),
        serializeStoringSummary(
          summary({ id: 'po-2', stored: null, received: null, unit: '' }),
        ),
      ]),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleStoringContainerSummaries'),
      'GetArticleStoringContainerSummariesResponse',
    );
    expect(xml).toContain(
      '<ArticleStoringContainerSummary><Number>PO-2026-0001',
    );
    expect(xml).toContain('<Date>2026-12-10</Date>');
    expect(xml).toContain('<ActualQuantity>1.000</ActualQuantity>');
    expect(xml).toContain('<TargetQuantity>4.000</TargetQuantity>');
    expect(xml).toContain('<ActualQuantity xmlns:xsi=');
    expect(xml).toContain('xsi:nil="true"/>');
    expect(xml).not.toContain('<NoticeSummary>');
  });

  it('GetArticleStoringContainerSummaries with an empty list', () => {
    const xml = serializeResult('GetArticleStoringContainerSummaries', base, [
      serializeGroup('ArticleStoringContainerSummaries', []),
    ]);

    expectConforms(
      resultOf(xml, 'GetArticleStoringContainerSummaries'),
      'GetArticleStoringContainerSummariesResponse',
    );
  });
});
