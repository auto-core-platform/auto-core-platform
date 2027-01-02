import { describe, expect, it } from 'vitest';
import { catalogHitSkuHash } from '../../workshop/catalog-hit-sku.js';
import { toOperationPart } from './guarded-price-discovery-list.js';
import { mapInventoryPriceOperation } from './guarded-price-operation.mapper.js';

const TENANT = 'tenant-1';

type PartItem = Parameters<typeof toOperationPart>[1];

function item(overrides: Partial<PartItem> = {}): PartItem {
  return {
    name: 'Ölfilter',
    sku: 'OF-1007-MAH',
    source_system: null,
    external_article_id: null,
    oem_numbers: null,
    brand: { name: 'Mahle' },
    ...overrides,
  };
}

function catalogHit(overrides: Partial<PartItem> = {}): PartItem {
  const hash = catalogHitSkuHash(TENANT, 'TECDOC', 'ext-1', 8);
  return item({
    sku: `TECDOC-BOSCH-TDQA1120R1FIL-${hash}`,
    source_system: 'TECDOC',
    external_article_id: 'ext-1',
    ...overrides,
  });
}

describe('toOperationPart (AUT-2452)', () => {
  it('uses the manual SKU as part number and exposes name and brand', () => {
    expect(toOperationPart(TENANT, item())).toEqual({
      partName: 'Ölfilter',
      brand: 'Mahle',
      partNumber: 'OF-1007-MAH',
    });
  });

  it('never uses the generated catalog key as part number', () => {
    const part = toOperationPart(
      TENANT,
      catalogHit({ oem_numbers: ['', '1109.AL'] }),
    );
    expect(part.partNumber).toBe('1109.AL');
  });

  it('returns no part number for a catalog key without OEM number', () => {
    const part = toOperationPart(TENANT, catalogHit({ brand: null }));
    expect(part).toEqual({ partName: 'Ölfilter', brand: null, partNumber: null });
  });

  it('keeps the readable supplier article number as part number', () => {
    const part = toOperationPart(
      TENANT,
      item({ sku: 'SUP-4711', source_system: 'SUPPLIER_X' }),
    );
    expect(part.partNumber).toBe('SUP-4711');
  });

  it('keeps the readable SKU of a DMS part-import item with an external id', () => {
    const part = toOperationPart(
      TENANT,
      item({
        sku: '06J-115-403-Q',
        source_system: 'DMS',
        external_article_id: 'P-001',
        oem_numbers: null,
      }),
    );
    expect(part.partNumber).toBe('06J-115-403-Q');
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
    const dto = mapInventoryPriceOperation(row, toOperationPart(TENANT, item()));
    expect(dto.partName).toBe('Ölfilter');
  });
});
