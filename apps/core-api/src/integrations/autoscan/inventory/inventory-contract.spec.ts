import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  expectConforms,
  resultOf,
} from '../soap/contract-conformance.spec.support.js';
import { serializeResult } from '../soap/soap-response.js';
import {
  serializeCount,
  serializeCountLine,
  serializeCountSummary,
} from './inventory-serializer.js';
import type { CountLineView, CountView } from './inventory-view.js';

const D = (value: number) => new Prisma.Decimal(value);
const base = { statusCode: '0', message: 'OK', displayMessage: '' };

const line = (overrides: Partial<CountLineView> = {}): CountLineView => ({
  id: 'line-1',
  sku: 'SKU-1',
  externalArticleId: null,
  name: 'Oil filter & <seal>',
  unit: 'pcs',
  ean: '4012345678901',
  oemNumbers: ['OEM-1'],
  storageCode: 'BIN-1',
  storageName: 'Bin 1',
  target: D(5),
  counted: null,
  ...overrides,
});

const count = (lines: CountLineView[]): CountView => ({
  id: 'count-1',
  number: 'IV-2026-0001',
  description: 'Year end',
  effectiveDate: new Date('2026-12-31T00:00:00Z'),
  status: 'COUNTING',
  lines,
});

describe('inventory acquisition responses conform to the WSDL types (AUT-1198)', () => {
  it.each(['GetInventoryAcquisition', 'InitInventoryAcquisition'] as const)(
    '%s with a counted and an uncounted line',
    (operation) => {
      const xml = serializeResult(operation, base, [
        serializeCount(
          count([
            line({ counted: D(7) }),
            line({ id: 'line-2', sku: 'SKU-2' }),
          ]),
        ),
      ]);

      expectConforms(resultOf(xml, operation), `${operation}Response`);
      expect(xml).toContain('<Number>IV-2026-0001</Number>');
      expect(xml).toContain('<AcquisitionDate>2026-12-31</AcquisitionDate>');
      expect(xml).toContain('<SupportsInit>true</SupportsInit>');
      expect(xml).toContain('<SupportsAddLineItem>true</SupportsAddLineItem>');
      expect(xml).toContain('<IsAcquired>true</IsAcquired>');
      expect(xml).toContain('<IsAcquired>false</IsAcquired>');
      expect(xml).toContain('Oil filter &amp; &lt;seal&gt;');
      // autoscan treats any LotTracking as a lot-tracked article and asks for a batch on count (AUT-2433).
      expect(xml).not.toContain('<LotTracking>');
    },
  );

  it('GetInventoryAcquisition with no lines', () => {
    const xml = serializeResult('GetInventoryAcquisition', base, [
      serializeCount(count([])),
    ]);
    expectConforms(
      resultOf(xml, 'GetInventoryAcquisition'),
      'GetInventoryAcquisitionResponse',
    );
  });

  it('GetInventoryAcquisitionSummaries sums the lines', () => {
    const xml = serializeResult('GetInventoryAcquisitionSummaries', base, [
      `<InventoryAcquisitionSummaries>${serializeCountSummary(
        count([line({ counted: D(3) }), line({ id: 'line-2', target: D(2) })]),
      )}</InventoryAcquisitionSummaries>`,
    ]);
    expectConforms(
      resultOf(xml, 'GetInventoryAcquisitionSummaries'),
      'GetInventoryAcquisitionSummariesResponse',
    );
    expect(xml).toContain('<ActualQuantity>3.000</ActualQuantity>');
    expect(xml).toContain('<TargetQuantity>7.000</TargetQuantity>');
    expect(xml).toContain('<Unit>pcs</Unit>');
  });

  it('AddInventoryAcquisitionLineItem and UpdateInventoryAcquisitionLineItem', () => {
    const added = serializeResult('AddInventoryAcquisitionLineItem', base, [
      serializeCountLine('LineItem', line({ target: D(0) })),
    ]);
    expectConforms(
      resultOf(added, 'AddInventoryAcquisitionLineItem'),
      'AddInventoryAcquisitionLineItemResponse',
    );
    const updated = serializeResult(
      'UpdateInventoryAcquisitionLineItem',
      base,
      [
        serializeCountLine('LineItem', line({ counted: D(8) })),
        '<RelatedLineItems></RelatedLineItems>',
      ],
    );
    expectConforms(
      resultOf(updated, 'UpdateInventoryAcquisitionLineItem'),
      'UpdateInventoryAcquisitionLineItemResponse',
    );
    expect(updated).toContain('<ActualQuantity>8.000</ActualQuantity>');
    expect(added).not.toContain('<LotTracking>');
    expect(updated).not.toContain('<LotTracking>');
  });

  it('FinishInventoryAcquisition answers the base fields only', () => {
    const xml = serializeResult('FinishInventoryAcquisition', base);
    expectConforms(
      resultOf(xml, 'FinishInventoryAcquisition'),
      'FinishInventoryAcquisitionResponse',
    );
  });
});
