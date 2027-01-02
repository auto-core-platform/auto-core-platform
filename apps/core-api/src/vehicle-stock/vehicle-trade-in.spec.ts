import { describe, expect, it } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertTradeInFirstRegistrationNotFuture,
  assertTradeInIsNotSoldVehicle,
  assertValidTradeInAllowance,
  buildMarginSaleInvoiceLines,
  netAmountDue,
  tradeInOffset,
} from './vehicle-trade-in.js';

const d = (value: string) => new Prisma.Decimal(value);

describe('vehicle-trade-in', () => {
  describe('assertTradeInIsNotSoldVehicle', () => {
    it('accepts a trade-in VIN that differs from the sold vehicle', () => {
      expect(() =>
        assertTradeInIsNotSoldVehicle(
          'TRADEIN00000000001',
          'SALE0000000000001',
        ),
      ).not.toThrow();
    });

    it('rejects a trade-in VIN equal to the vehicle being sold', () => {
      expect(() =>
        assertTradeInIsNotSoldVehicle('SALE0000000000001', 'SALE0000000000001'),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('assertTradeInFirstRegistrationNotFuture', () => {
    const now = new Date('2026-10-09T12:00:00Z');

    it('accepts an absent or past first registration date', () => {
      expect(() =>
        assertTradeInFirstRegistrationNotFuture(undefined, now),
      ).not.toThrow();
      expect(() =>
        assertTradeInFirstRegistrationNotFuture(new Date('2016-03-01'), now),
      ).not.toThrow();
    });

    it('rejects a first registration date in the future', () => {
      expect(() =>
        assertTradeInFirstRegistrationNotFuture(new Date('2027-01-01'), now),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('assertValidTradeInAllowance', () => {
    it('accepts an allowance above zero and up to the sale price', () => {
      expect(() =>
        assertValidTradeInAllowance(d('15000.00'), d('20000.00')),
      ).not.toThrow();
      expect(() =>
        assertValidTradeInAllowance(d('20000.00'), d('20000.00')),
      ).not.toThrow();
    });

    it('rejects a zero allowance', () => {
      expect(() => assertValidTradeInAllowance(d('0'), d('20000'))).toThrow(
        UnprocessableEntityException,
      );
    });

    it('rejects a negative allowance', () => {
      expect(() => assertValidTradeInAllowance(d('-1.00'), d('20000'))).toThrow(
        UnprocessableEntityException,
      );
    });

    it('rejects an allowance above the sale price so the amount due cannot go negative', () => {
      expect(() =>
        assertValidTradeInAllowance(d('20000.01'), d('20000.00')),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('netAmountDue', () => {
    it('nets the allowance from the sale price', () => {
      expect(netAmountDue(d('20000.00'), d('15000.00')).toFixed(2)).toBe(
        '5000.00',
      );
    });

    it('returns the full sale price when there is no trade-in', () => {
      expect(netAmountDue(d('20000.00'), null).toFixed(2)).toBe('20000.00');
    });

    it('allows a full-value trade-in that leaves nothing to pay', () => {
      expect(netAmountDue(d('12000.00'), d('12000.00')).toFixed(2)).toBe(
        '0.00',
      );
    });
  });

  describe('buildMarginSaleInvoiceLines', () => {
    const base = {
      vehicleDescription: '2018 Volkswagen Golf VIN WVWSALE0000000001',
      salePrice: d('20000.00'),
      taxRate: d('20'),
      revenueGroup: { id: 7, name: 'Fahrzeug Differenz' },
    };

    it('bills one line at the full sale price, trade-in or not', () => {
      const lines = buildMarginSaleInvoiceLines(base);

      expect(lines).toHaveLength(1);
      expect(lines[0].line_total.toFixed(2)).toBe('20000.00');
      expect(lines[0].unit_price.toFixed(2)).toBe('20000.00');
      expect(lines[0].revenue_group_id).toBe(7);
      expect(lines[0].tax_rate.toFixed(2)).toBe('20.00');
    });
  });

  describe('tradeInOffset', () => {
    it('AUT-3583: freezes the car only, without an English prefix', () => {
      expect(
        tradeInOffset(
          {
            year: 2016,
            make: 'Skoda',
            model: 'Octavia',
            vin: 'TRDNB000000000001',
            purchase_price: d('15000'),
          },
          'de',
        ),
      ).toEqual({
        description: 'Skoda Octavia, Baujahr 2016, FIN TRDNB000000000001',
        amount: d('15000'),
      });
    });
  });
});
