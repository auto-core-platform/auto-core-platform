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
