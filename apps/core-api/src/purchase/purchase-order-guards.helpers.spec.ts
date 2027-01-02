import { describe, expect, it } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  assertVendorActiveForOrdering,
  validateCatalogItemsForVendor,
} from './purchase-order-guards.helpers.js';

describe('assertVendorActiveForOrdering (AUT-2574 A14)', () => {
  it('lets an active vendor through', () => {
    expect(() =>
      assertVendorActiveForOrdering({ is_active: true }),
    ).not.toThrow();
  });

  it('rejects an inactive vendor with 409 PURCHASE_ORDER_VENDOR_INACTIVE', () => {
    expect.assertions(2);
    try {
      assertVendorActiveForOrdering({ is_active: false });
    } catch (e) {
      expect(e).toBeInstanceOf(ConflictException);
      expect((e as ConflictException).getResponse()).toMatchObject({
        code: 'PURCHASE_ORDER_VENDOR_INACTIVE',
      });
    }
  });
});

describe('validateCatalogItemsForVendor', () => {
  it('throws 404 CATALOG_ITEM_NOT_FOUND without the requested ID', () => {
    expect.assertions(3);
    const run = () =>
      validateCatalogItemsForVendor(
        [{ catalogItemId: 'catalog-secret-id' }],
        new Map(),
        { name: 'Vendor', supportedBrands: [] },
      );
    expect(run).toThrow(NotFoundException);
    try {
      run();
    } catch (e) {
      const body = (e as NotFoundException).getResponse() as {
        code: string;
        message: string;
      };
      expect(body.code).toBe('CATALOG_ITEM_NOT_FOUND');
      expect(JSON.stringify(body)).not.toContain('catalog-secret-id');
    }
  });
});

describe('validateCatalogItemsForVendor brand warning (AUT-4351)', () => {
  const catalog = new Map([
    [
      'item-1',
      {
        id: 'item-1',
        sku: 'OF-1',
        name: 'Oil filter',
        unit: 'PCS',
        brand_id: 2,
        brand: { id: 2, name: 'Mann' },
      },
    ],
  ]) as unknown as Parameters<typeof validateCatalogItemsForVendor>[1];
  const run = (
    supportedBrands: Array<{ id: number; name: string }>,
    confirmOtherBrands?: boolean,
  ) =>
    validateCatalogItemsForVendor(
      [{ catalogItemId: 'item-1' }],
      catalog,
      { name: 'Teile', supportedBrands },
      undefined,
      confirmOtherBrands,
    );

  it('orders any part from a supplier without brands', () => {
    expect(() => run([])).not.toThrow();
  });

  it('orders a matching brand', () => {
    expect(() => run([{ id: 2, name: 'Mann' }])).not.toThrow();
  });

  it('warns for another brand and orders it once confirmed', () => {
    expect(() => run([{ id: 1, name: 'Bosch' }])).toThrow(
      'is not assigned the brand Mann (part OF-1)',
    );
    expect(() => run([{ id: 1, name: 'Bosch' }], true)).not.toThrow();
  });
});
