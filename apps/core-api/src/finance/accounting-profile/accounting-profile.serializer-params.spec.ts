import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  mergeAccountingProfileSerializerParams,
  parseAccountingProfileSerializerParams,
  resolveDatevPurchaseTaxKeys,
  resolveDatevThirdCountryExpenseAccount,
  serializeAccountingProfileSerializerParams,
} from './accounting-profile.serializer-params.js';

describe('accounting-profile serializer params (RZL)', () => {
  it('returns empty params for missing or non-RZL input', () => {
    expect(parseAccountingProfileSerializerParams(null)).toEqual({});
    expect(parseAccountingProfileSerializerParams({})).toEqual({});
  });

  it('keeps legacy RZL params without Steuercodes as explicit nulls', () => {
    expect(
      parseAccountingProfileSerializerParams({
        rzl: { firmNumber: 'FN-1', costCenterLength: 4 },
      }),
    ).toEqual({
      rzl: {
        firmNumber: 'FN-1',
        costCenterLength: 4,
        steuercodes: { vat20: null, vat13: null, vat10: null },
      },
    });
  });

  it('trims Steuercodes and round-trips them through storage', () => {
    const parsed = parseAccountingProfileSerializerParams({
      rzl: {
        firmNumber: ' FN-9 ',
        steuercodes: { vat20: ' 20 ', vat13: '13', vat10: '' },
      },
    });

    expect(parsed.rzl?.steuercodes).toEqual({
      vat20: '20',
      vat13: '13',
      vat10: null,
    });
    expect(serializeAccountingProfileSerializerParams(parsed)).toEqual({
      rzl: {
        firmNumber: 'FN-9',
        costCenterLength: null,
        steuercodes: { vat20: '20', vat13: '13', vat10: null },
      },
    });
  });

  it.each([
    { vat20: 'ABC' },
    { vat13: '12345' },
    { vat10: 10 },
    { vat20: '2 0' },
  ])('rejects invalid Steuercode %o', (steuercodes) => {
    expect(() =>
      parseAccountingProfileSerializerParams({ rzl: { steuercodes } }),
    ).toThrow(BadRequestException);
  });

  it('rejects a non-object steuercodes value', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        rzl: { steuercodes: ['20'] },
      }),
    ).toThrow('serializerParams.rzl.steuercodes must be an object');
  });
});

describe('AUT-1541: purchase expense account', () => {
  it('keeps a numeric expense account through parse, merge and storage', () => {
    const parsed = parseAccountingProfileSerializerParams({
      purchaseExpenseAccount: '3400',
    });
    expect(parsed).toEqual({ purchaseExpenseAccount: '3400' });
    expect(serializeAccountingProfileSerializerParams(parsed)).toEqual({
      purchaseExpenseAccount: '3400',
    });
    expect(
      mergeAccountingProfileSerializerParams(
        { purchaseExpenseAccount: '3400' },
        { roundingAccount: '4900' },
      ),
    ).toEqual({ purchaseExpenseAccount: '3400', roundingAccount: '4900' });
    expect(
      mergeAccountingProfileSerializerParams(
        { purchaseExpenseAccount: '3400' },
        { purchaseExpenseAccount: null },
      ),
    ).toEqual({});
  });

  it('rejects an expense account that is not 1 to 9 digits', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        purchaseExpenseAccount: '34-00',
      }),
    ).toThrow(BadRequestException);
  });
});

describe('AUT-3274: accounts per cost type', () => {
  const stored = { purchaseCostTypeAccounts: { RENT: '7400' } };

  it('keeps set accounts through merge and storage and drops unset ones', () => {
    const parsed = parseAccountingProfileSerializerParams({
      purchaseCostTypeAccounts: { RENT: '7400', ENERGY: null },
    });
    expect(parsed).toEqual(stored);
    expect(serializeAccountingProfileSerializerParams(parsed)).toEqual(stored);
    expect(mergeAccountingProfileSerializerParams(stored, {})).toEqual(stored);
  });

  it('replaces the stored map and clears it with an empty one', () => {
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        purchaseCostTypeAccounts: { ENERGY: '7200' },
      }),
    ).toEqual({ purchaseCostTypeAccounts: { ENERGY: '7200' } });
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        purchaseCostTypeAccounts: {},
      }),
    ).toEqual({});
  });

  it('rejects an account that is not 1 to 9 digits', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        purchaseCostTypeAccounts: { RENT: '74-00' },
      }),
    ).toThrow(BadRequestException);
  });
});

describe('AUT-2885: DATEV purchase tax keys and third-country expense account', () => {
  it('resolves suggested defaults (19/18/94/91) when unset, preserves explicit null when cleared, and allows custom keys', () => {
    expect(resolveDatevPurchaseTaxKeys({})).toEqual({
      intraCommunity19: '19',
      intraCommunity7: '18',
      reverseCharge19: '94',
      reverseCharge7: '91',
    });
    expect(resolveDatevThirdCountryExpenseAccount({})).toBeNull();

    const merged = mergeAccountingProfileSerializerParams(
      {},
      {
        datev: {
          purchaseTaxKeys: {
            intraCommunity19: null,
            reverseCharge7: '92',
          },
          thirdCountryExpenseAccount: '3550',
        },
      },
    );
    expect(resolveDatevPurchaseTaxKeys(merged)).toEqual({
      intraCommunity19: null,
      intraCommunity7: '18',
      reverseCharge19: '94',
      reverseCharge7: '92',
    });
    expect(resolveDatevThirdCountryExpenseAccount(merged)).toBe('3550');
  });

  it('keeps a cleared key cleared when a partial patch carries it as undefined', () => {
    const merged = mergeAccountingProfileSerializerParams(
      { datev: { purchaseTaxKeys: { intraCommunity19: null } } },
      {
        datev: {
          purchaseTaxKeys: {
            intraCommunity19: undefined,
            reverseCharge7: '92',
          },
        },
      },
    );
    expect(resolveDatevPurchaseTaxKeys(merged).intraCommunity19).toBeNull();
    expect(resolveDatevPurchaseTaxKeys(merged).reverseCharge7).toBe('92');
  });

  it('rejects non-digit keys or invalid third-country account', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        datev: { purchaseTaxKeys: { intraCommunity19: '19a' } },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseAccountingProfileSerializerParams({
        datev: { thirdCountryExpenseAccount: '35-50' },
      }),
    ).toThrow(BadRequestException);
  });
});

describe('AUT-2904: booking rows per line switch', () => {
  it('is stored only when on and can be switched off again', () => {
    const on = mergeAccountingProfileSerializerParams(
      {},
      { bookingRowsPerLine: true },
    );
    expect(serializeAccountingProfileSerializerParams(on)).toEqual({
      bookingRowsPerLine: true,
    });

    expect(mergeAccountingProfileSerializerParams(on, {})).toEqual(on);

    const off = mergeAccountingProfileSerializerParams(on, {
      bookingRowsPerLine: false,
    });
    expect(serializeAccountingProfileSerializerParams(off)).toEqual({});
  });

  it('rejects a value that is not a boolean', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({ bookingRowsPerLine: 'yes' }),
    ).toThrow('serializerParams.bookingRowsPerLine must be a boolean');
  });
});

describe('accounting-profile serializer params (bad debt accounts, AUT-4237)', () => {
  it('keeps one VAT correction account per rate and margin, without empty keys', () => {
    const parsed = parseAccountingProfileSerializerParams({
      badDebtTaxAccounts: { vat20: '3520', vat10: null, margin: '3530', x: '1' },
    });

    expect(serializeAccountingProfileSerializerParams(parsed)).toEqual({
      badDebtTaxAccounts: { vat20: '3520', margin: '3530' },
    });
  });

  it('replaces the stored accounts with a sent object and keeps them otherwise', () => {
    const stored = { badDebtTaxAccounts: { vat19: '1776', vat7: '1771' } };

    expect(mergeAccountingProfileSerializerParams(stored, {})).toEqual(stored);
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        badDebtTaxAccounts: { vat19: '1777', vat7: null },
      }),
    ).toEqual({ badDebtTaxAccounts: { vat19: '1777' } });
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        badDebtTaxAccounts: null,
      }),
    ).toEqual({});
  });

  it('refuses an account that is not a number', () => {
    expect(() =>
      parseAccountingProfileSerializerParams({
        badDebtTaxAccounts: { vat13: 'abc' },
      }),
    ).toThrow('serializerParams.badDebtTaxAccounts.vat13');
  });
});
