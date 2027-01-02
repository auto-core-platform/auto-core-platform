import { describe, expect, it } from 'vitest';
import {
  Prisma,
  VehiclePurchaseBillDecision,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import {
  assertBillVat,
  billBookingDay,
  billFigures,
  includedVat,
  payableAmount,
  resultEffect,
} from './vehicle-purchase-bill.helpers.js';

const money = (value: number) => new Prisma.Decimal(value);

describe('vehicle purchase bill (AUT-4605)', () => {
  it('compares the gross of the bill with the received price', () => {
    expect(billFigures(money(20000), 20230, 0).difference.toFixed(2)).toBe(
      '230.00',
    );
    expect(billFigures(money(20000), 16000, 3040).difference.toFixed(2)).toBe(
      '-960.00',
    );
    expect(() => billFigures(money(20000), 0, 0)).toThrow();
  });

  it('takes VAT on the bill only for a purchase with shown VAT', () => {
    const shown = VehiclePurchaseTaxBasis.VAT_SHOWN;
    expect(() => assertBillVat(3800, shown)).not.toThrow();
    expect(() => assertBillVat(0, shown)).toThrow();
    for (const taxBasis of [
      VehiclePurchaseTaxBasis.DEALER_MARGIN,
      VehiclePurchaseTaxBasis.EXEMPT_NO_VAT,
      VehiclePurchaseTaxBasis.EU_TAX_FREE,
    ]) {
      expect(() => assertBillVat(0, taxBasis)).not.toThrow();
      expect(() => assertBillVat(1, taxBasis)).toThrow();
    }
    expect(includedVat(money(23800), shown, money(19)).toFixed(2)).toBe(
      '3800.00',
    );
    expect(
      includedVat(
        money(23800),
        VehiclePurchaseTaxBasis.DEALER_MARGIN,
        money(19),
      ).toFixed(2),
    ).toBe('0.00');
  });

  it('owes the accepted bill, and the price while a difference is complained about', () => {
    const bill = (decision: VehiclePurchaseBillDecision) => ({
      decision,
      difference: money(230),
    });
    const owed = (decision: VehiclePurchaseBillDecision) =>
      payableAmount(money(20000), bill(decision)).toFixed(2);
    expect(owed(VehiclePurchaseBillDecision.ACCEPTED)).toBe('20230.00');
    expect(owed(VehiclePurchaseBillDecision.COMPLAINT)).toBe('20000.00');
  });

  it('moves the result by the net difference where the purchase showed VAT', () => {
    const effect = (taxBasis: VehiclePurchaseTaxBasis) =>
      resultEffect({
        price: money(23800),
        difference: money(238),
        taxBasis,
        vatRate: money(19),
      }).toFixed(2);
    expect(effect(VehiclePurchaseTaxBasis.VAT_SHOWN)).toBe('200.00');
    expect(effect(VehiclePurchaseTaxBasis.DEALER_MARGIN)).toBe('238.00');
  });

  it('books a bill of a locked month on the first open day', () => {
    const day = new Date('2026-01-31T00:00:00.000Z');
    const lock = { day, lockDate: day };
    expect(billBookingDay('2026-01-15', lock)).toBe('2026-02-01');
    expect(billBookingDay('2026-02-03', lock)).toBe('2026-02-03');
    expect(billBookingDay('2026-01-15', null)).toBe('2026-01-15');
  });
});
