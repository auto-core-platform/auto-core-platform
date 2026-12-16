import { toOperationPart } from './guarded-price-discovery-list.js';
import { mapInventoryPriceOperation } from './guarded-price-operation.mapper.js';

const base = {
  name: 'Ölfilter',
  sku: 'OF-1007-MAH',
  external_article_id: null,
  oem_numbers: null,
  brand: { name: 'Mahle' },
};

describe('toOperationPart (AUT-2452)', () => {
  it('uses the manual SKU as part number and exposes name and brand', () => {
    expect(toOperationPart(base)).toEqual({
      partName: 'Ölfilter',
      brand: 'Mahle',
      partNumber: 'OF-1007-MAH',
    });
  });

  it('never uses the technical catalog key as part number', () => {
    const part = toOperationPart({
      ...base,
      sku: 'TECDOC-BOSCH-TDQA1120R1FIL-ea14af88',
      external_article_id: 'ext-1',
      oem_numbers: ['', '1109.AL'],
    });
    expect(part.partNumber).toBe('1109.AL');
  });

  it('returns no part number or brand when none is stored', () => {
    const part = toOperationPart({
      ...base,
      sku: 'TECDOC-X-Y-12345678',
      external_article_id: 'ext-2',
      brand: null,
    });
    expect(part).toEqual({ partName: 'Ölfilter', brand: null, partNumber: null });
  });
});

describe('toOperationPart supplier import (AUT-2452)', () => {
  it('keeps the readable supplier article number as part number', () => {
    expect(
      toOperationPart({ ...base, sku: 'SUP-4711', external_article_id: null }).partNumber,
    ).toBe('SUP-4711');
  });
});

describe('mapInventoryPriceOperation part data (AUT-2452)', () => {
  const row = {
    key: 'k',
    item_id: 'i',
    sku: 'SKU',
    state: 'APPLIED',
    kind: 'RETAIL_PRICE',
    expected_revision: BigInt(1),
    target_minor: BigInt(1200),
    basis_minor: BigInt(1000),
    accepted_at: new Date('2026-10-01T10:00:00Z'),
    final_at: null,
    error_code: null,
  } as never;

  it('falls back to null when the part cannot be resolved', () => {
    const dto = mapInventoryPriceOperation(row);
    expect([dto.partName, dto.brand, dto.partNumber]).toEqual([null, null, null]);
  });

  it('carries the resolved part', () => {
    const dto = mapInventoryPriceOperation(row, toOperationPart(base));
    expect(dto.partName).toBe('Ölfilter');
  });
});
