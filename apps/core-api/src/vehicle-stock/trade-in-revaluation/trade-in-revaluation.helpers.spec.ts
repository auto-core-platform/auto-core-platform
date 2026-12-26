import { describe, expect, it } from '@jest/globals';
import {
  Prisma,
  VehiclePurchaseStatus,
  VehiclePurchaseTaxBasis,
  VehicleSaleStatus,
} from '@prisma/client';
import {
  assertLowerValue,
  findValueBlock,
  loanSplit,
  mileageDifference,
  type ValueBlockFacts,
} from './trade-in-revaluation.helpers.js';

const money = (value: number) => new Prisma.Decimal(value);

const OPEN: ValueBlockFacts = {
  saleStatus: VehicleSaleStatus.INVOICED,
  invoiceCredited: false,
  purchaseStatus: VehiclePurchaseStatus.RECEIVED,
  hasActualValue: false,
  taxBasis: null,
  carGone: false,
};

describe('trade-in value rules (AUT-4602)', () => {
  it.each<[string, Partial<ValueBlockFacts>, string | null]>([
    ['an invoiced sale', {}, null],
    [
      'an invoice taxed on an actual value (AUT-4240)',
      { hasActualValue: true },
      'VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT',
    ],
    [
      'a draft with an actual value',
      { saleStatus: VehicleSaleStatus.DRAFT, hasActualValue: true },
      null,
    ],
    ['a draft', { saleStatus: VehicleSaleStatus.DRAFT }, null],
    ['a sold car', { carGone: true }, 'VEHICLE_TRADE_IN_CAR_SOLD'],
    [
      'a credited invoice',
      { invoiceCredited: true },
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    ],
    [
      'a cancelled sale',
      { saleStatus: VehicleSaleStatus.CANCELLED },
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    ],
    [
      'a cancelled purchase',
      { purchaseStatus: VehiclePurchaseStatus.CANCELLED },
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    ],
    [
      'no trade-in',
      { purchaseStatus: null },
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    ],
    [
      'a seller invoice with VAT',
      { taxBasis: VehiclePurchaseTaxBasis.VAT_SHOWN },
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    ],
  ])('answers for %s', (_name, facts, expected) => {
    expect(findValueBlock({ ...OPEN, ...facts })).toBe(expected);
  });

  it('accepts only a value above zero and below the current one', () => {
    expect(() => assertLowerValue(money(6800), money(8000))).not.toThrow();
    for (const value of [8000, 9000, 0]) {
      expect(() => assertLowerValue(money(value), money(8000))).toThrow();
    }
  });

  it('shows the mileage difference only when both values are known', () => {
    expect(mileageDifference(60000, 72000)).toBe(12000);
    expect(mileageDifference(null, 72000)).toBeNull();
    expect(mileageDifference(60000, null)).toBeNull();
  });

  it('splits an open loan again for the new value', () => {
    const loan = {
      loan_open: true,
      loan_bank: 'Demo Bank',
      loan_amount: money(7000),
    };
    expect(loanSplit(loan, money(8000))).toMatchObject({
      to_bank: '7000.00',
      remainder: '1000.00',
    });
    expect(loanSplit(loan, money(6800))).toMatchObject({
      to_bank: '6800.00',
      remainder: '-200.00',
    });
    expect(loanSplit({ ...loan, loan_open: false }, money(6800))).toBeNull();
    // AUT-4601: the recorded financing wins over what the seller declared.
    expect(
      loanSplit(
        { ...loan, loan: { bank: 'Testbank', amount: money(5000) } },
        money(6800),
      ),
    ).toMatchObject({ bank: 'Testbank', to_bank: '5000.00' });
  });
});
