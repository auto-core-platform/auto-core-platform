import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { maskVendorBankDetails } from './vendor-bank-mask.js';

describe('maskVendorBankDetails (AUT-3702)', () => {
  const vendor = {
    iban: 'AT611904300234573201',
    bic: 'BKAUATWW',
    own_customer_number: null,
  };

  it('masks vendors at any depth and keeps other values', () => {
    const createdAt = new Date('2020-01-01T00:00:00Z');
    const total = new Prisma.Decimal('1.50');
    const masked = maskVendorBankDetails({
      data: [{ vendor, createdAt, total }],
    }) as { data: Array<Record<string, unknown>> };
    expect(masked.data[0].vendor).toMatchObject({
      iban: 'AT61************3201',
      bic: 'BKAU****',
    });
    expect(masked.data[0].createdAt).toBe(createdAt);
    expect(masked.data[0].total).toBe(total);
    expect(vendor.iban).toBe('AT611904300234573201');
  });

  it('leaves bank accounts that are not vendor rows alone', () => {
    const account = { iban: 'AT611904300234573201' };
    expect(maskVendorBankDetails(account)).toEqual(account);
  });
});
