import { NotFoundException } from '@nestjs/common';
import { validateCatalogItemsForVendor } from './purchase-order-guards.helpers.js';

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
