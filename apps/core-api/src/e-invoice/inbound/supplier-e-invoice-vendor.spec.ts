import { describe, expect, it } from '@jest/globals';
import { compareBankAccounts } from '../../purchase/purchase-invoice-e-invoice.js';
import { defaultPurchaseTax } from './supplier-e-invoice-comparison.service.js';
import {
  findSellerMismatch,
  suggestVendor,
} from './supplier-e-invoice-vendor.js';

const VAT_ID = 'ATU12345678';
const vendor = (id: string, vat_id: string | null, is_active = true) => ({
  id,
  vat_id,
  is_active,
});

describe('suggestVendor (AUT-4302)', () => {
  it('finds one vendor by VAT ID, however it is written', () => {
    expect(
      suggestVendor(
        'atu 1234 5678',
        [vendor('a', VAT_ID), vendor('b', 'X')],
        [],
      ),
    ).toEqual({
      suggestion: 'ONE',
      suggestedVendorId: 'a',
      isProvenByVatId: true,
      sellerVendorIds: ['a'],
    });
  });

  it('chooses none of two vendors', () => {
    expect(
      suggestVendor(VAT_ID, [vendor('a', VAT_ID), vendor('b', VAT_ID)], []),
    ).toMatchObject({ suggestion: 'SEVERAL', suggestedVendorId: null });
  });

  it('suggests no inactive vendor, but keeps it for the search for a bill', () => {
    expect(
      suggestVendor(VAT_ID, [vendor('a', VAT_ID, false)], []),
    ).toMatchObject({ suggestion: 'NONE', sellerVendorIds: ['a'] });
  });

  it('does not replace an unknown VAT ID by the tax number', () => {
    expect(suggestVendor(VAT_ID, [], [vendor('t', null)])).toMatchObject({
      suggestion: 'NONE',
      sellerVendorIds: ['t'],
    });
  });

  it('takes a tax number as an unproven suggestion', () => {
    const hits = [vendor('t', null), vendor('t', null)];
    expect(suggestVendor(null, [], hits)).toMatchObject({
      suggestion: 'ONE',
      suggestedVendorId: 't',
      isProvenByVatId: false,
    });
  });
});

describe('findSellerMismatch (AUT-4302)', () => {
  it('needs two different VAT IDs', () => {
    expect(findSellerMismatch(VAT_ID, { vat_id: 'DE123456789' })).toEqual({
      fileVatId: VAT_ID,
      vendorVatId: 'DE123456789',
    });
    expect(findSellerMismatch(VAT_ID, { vat_id: 'atu12345678' })).toBeNull();
    expect(findSellerMismatch(VAT_ID, { vat_id: null })).toBeNull();
    expect(findSellerMismatch(null, { vat_id: VAT_ID })).toBeNull();
  });
});

describe('bank account of the file (AUT-4302)', () => {
  const known = 'AT61 1904 3002 3457 3201';
  const other = 'DE89370400440532013000';

  it.each([
    ['another account', [other], known, 1],
    ['a known and an unknown one', [known, other], known, 1],
    ['none stored', [other], null, 1],
  ])('warns about %s and masks it', (_name, fileIbans, stored, count) => {
    const mismatch = compareBankAccounts(fileIbans, stored);
    expect(mismatch?.unknownIbans).toHaveLength(count);
    expect(JSON.stringify(mismatch)).not.toContain('0440532013');
    expect(JSON.stringify(mismatch)).not.toContain('3002345732');
  });

  it('is silent for the stored account', () => {
    expect(compareBankAccounts(['at611904300234573201'], known)).toBeNull();
  });
});

describe('defaultPurchaseTax (AUT-4302)', () => {
  it.each([
    [null, null, 'DOMESTIC', '20'],
    ['at', VAT_ID, 'DOMESTIC', '20'],
    ['DE', 'DE123456789', 'INTRA_COMMUNITY', '0'],
    ['DE', null, 'DOMESTIC', '20'],
    ['CH', null, 'THIRD_COUNTRY', '0'],
  ])('%s with VAT ID %s', (address_country, vat_id, taxCode, taxRate) => {
    expect(defaultPurchaseTax({ address_country, vat_id }, 'AT')).toEqual({
      taxCode,
      taxRate,
    });
  });
});
