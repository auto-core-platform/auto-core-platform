import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertOtherBrandsConfirmed,
  vendorCarriesBrand,
} from './vendor-brand.js';

const bosch = { sku: 'BP-1', brand_id: 1, brand: { name: 'Bosch' } };
const mann = { sku: 'OF-1', brand_id: 2, brand: { name: 'Mann' } };
const noBrand = { sku: 'BOLT', brand_id: null, brand: null };

describe('supplier brand rule (AUT-4351)', () => {
  it('does not restrict a supplier without assigned brands', () => {
    const vendor = { name: 'Neu', supportedBrands: [] };
    expect(vendorCarriesBrand(vendor.supportedBrands, 2)).toBe(true);
    expect(() =>
      assertOtherBrandsConfirmed(vendor, [bosch, mann], undefined),
    ).not.toThrow();
  });

  it('accepts a matching brand and a part without a brand', () => {
    const vendor = { name: 'Teile', supportedBrands: [{ id: 1 }] };
    expect(() =>
      assertOtherBrandsConfirmed(vendor, [bosch, noBrand], undefined),
    ).not.toThrow();
  });

  it('names part, brand and the way to fix it for another brand', () => {
    const vendor = { name: 'Teile', supportedBrands: [{ id: 1 }] };
    let thrown: unknown;
    try {
      assertOtherBrandsConfirmed(vendor, [bosch, mann, mann], false);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toEqual({
      code: 'VENDOR_BRAND_NOT_SUPPORTED',
      message:
        'Vendor Teile is not assigned the brand Mann (part OF-1). Order anyway or add the brand at the supplier.',
      vendorName: 'Teile',
      brandName: 'Mann',
      itemNo: 'OF-1',
    });
  });

  it('lets another brand through once the user confirmed it', () => {
    const vendor = { name: 'Teile', supportedBrands: [{ id: 1 }] };
    expect(() =>
      assertOtherBrandsConfirmed(vendor, [mann], true),
    ).not.toThrow();
  });
});
