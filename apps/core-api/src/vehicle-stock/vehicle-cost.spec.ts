import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  costBasis,
  costBasisOfCurrentCycle,
  marginVatGross,
  taxPurchasePrice,
  taxPurchasePriceOfSale,
} from './vehicle-cost.js';
import { vehicleSaleVatRate } from './vehicle-sale-vat.js';

describe('vehicle-cost', () => {
  describe('marginVatGross', () => {
    it('computes VAT on positive margin using gross method at 20%', () => {
      const vat = marginVatGross(
        new Prisma.Decimal('12000'),
        new Prisma.Decimal('10000'),
        new Prisma.Decimal('20'),
      );
      expect(vat.toFixed(2)).toBe('333.33');
    });

    it('returns zero when sale price is not greater than cost', () => {
      const vat = marginVatGross(
        new Prisma.Decimal('9000'),
        new Prisma.Decimal('10000'),
        new Prisma.Decimal('20'),
      );
      expect(vat.toFixed(2)).toBe('0.00');
    });
  });

  describe('costBasis', () => {
    it('sums purchase, workshop cost, and adjustment and ignores sale', () => {
      const basis = costBasis([
        { entry_type: 'PURCHASE', amount: new Prisma.Decimal('10000') },
        { entry_type: 'WORKSHOP_COST', amount: new Prisma.Decimal('500') },
        { entry_type: 'ADJUSTMENT', amount: new Prisma.Decimal('-100') },
        { entry_type: 'SALE', amount: new Prisma.Decimal('-12000') },
      ]);
      expect(basis.toFixed(2)).toBe('10400.00');
    });
  });

  describe('margin VAT base (AUT-3568)', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 0, day));
    const row = (
      entry_type: string,
      amount: string,
      day: number,
      vehicle_sale_id: string | null = null,
      reversal_of_id: string | null = null,
    ) => ({
      entry_type,
      amount: new Prisma.Decimal(amount),
      createdAt: at(day),
      vehicle_sale_id,
      reversal_of_id,
    });
    const firstCycle = [
      row('PURCHASE', '10000', 1),
      row('WORKSHOP_COST', '1400', 2),
      row('ADJUSTMENT', '1000', 3),
    ];
    const sold = [...firstCycle, row('SALE', '-16000', 4, 's1')];
    const takenBack = row('SALE', '16000', 5, 's1', 'ledger-s1');
    const vat = (sale: string, purchase: string, country: 'AT' | 'DE') =>
      marginVatGross(
        new Prisma.Decimal(sale),
        new Prisma.Decimal(purchase),
        vehicleSaleVatRate(country),
      ).toFixed(2);

    it.each([
      ['16000', 'AT', '1000.00'],
      ['16000', 'DE', '957.98'],
      ['12000', 'AT', '333.33'],
      ['9000', 'AT', '0.00'],
    ] as const)(
      'taxes sale %s minus purchase price in %s as %s, whatever the costs',
      (sale, country, expected) => {
        const purchase = taxPurchasePrice(firstCycle);
        expect(purchase?.toFixed(2)).toBe('10000.00');
        expect(vat(sale, purchase!.toString(), country)).toBe(expected);
      },
    );

    it('lowers the price of the open cycle by a value correction (AUT-4602)', () => {
      const entries = [row('PURCHASE', '8000', 1), row('PURCHASE', '-1200', 2)];

      expect(taxPurchasePrice(entries)?.toFixed(2)).toBe('6800.00');
      expect(costBasisOfCurrentCycle(entries).toFixed(2)).toBe('6800.00');
    });

    it('keeps the purchase price after take-back, for a split and for a legacy combined row', () => {
      const split = [
        ...sold,
        takenBack,
        row('PURCHASE', '10000', 5, 's1'),
        row('ADJUSTMENT', '2400', 5, 's1'),
      ];
      const legacy = [...sold, takenBack, row('ADJUSTMENT', '12400', 5, 's1')];
      for (const entries of [split, legacy]) {
        expect(taxPurchasePrice(entries)?.toFixed(2)).toBe('10000.00');
        expect(costBasis(entries.slice(5)).toFixed(2)).toBe('12400.00');
      }
    });

    it('reads the purchase price of each sale from its own cycle', () => {
      const entries = [
        ...sold,
        row('PURCHASE', '7000', 6),
        row('SALE', '-9000', 7, 's2'),
      ];
      expect(taxPurchasePriceOfSale(entries, 's1')?.toFixed(2)).toBe(
        '10000.00',
      );
      expect(taxPurchasePriceOfSale(entries, 's2')?.toFixed(2)).toBe('7000.00');
    });

    it('returns null, never 0, without a recorded purchase price', () => {
      expect(taxPurchasePrice([row('ADJUSTMENT', '500', 2)])).toBeNull();
      // A cancelled intake leaves only the negative counter row.
      expect(
        taxPurchasePrice([row('PURCHASE', '-10000', 2, null, 'ledger-p1')]),
      ).toBeNull();
      expect(taxPurchasePriceOfSale(sold, 'unknown')).toBeNull();
    });
  });

  describe('costBasisOfCurrentCycle (AUT-3569)', () => {
    const receivedAt = new Date('2026-05-07T23:30:00.000Z');
    const row = (
      entryType: string,
      amount: string,
      bookedAt: Date,
      reversalOfId: string | null = null,
    ) => ({
      entry_type: entryType,
      amount: new Prisma.Decimal(amount),
      createdAt: bookedAt,
      reversal_of_id: reversalOfId,
    });
    const later = (minutes: number) =>
      new Date(receivedAt.getTime() + minutes * 60_000);

    it('counts a cost whose posting date lies before the receipt', () => {
      // A date-only cost is stored at 00:00; the e2e spec covers the Vienna calendar days.
      const transport = {
        ...row('ADJUSTMENT', '2400', later(5)),
        posting_date: new Date('2026-05-07T00:00:00.000Z'),
      };

      const basis = costBasisOfCurrentCycle([
        row('PURCHASE', '10000', receivedAt),
        transport,
      ]);

      expect(basis.toFixed(2)).toBe('12400.00');
    });

    it('nets a cost and its cancellation within the current acquisition to zero', () => {
      const basis = costBasisOfCurrentCycle([
        row('PURCHASE', '10000', receivedAt),
        row('ADJUSTMENT', '2400', later(5)),
        row('ADJUSTMENT', '-2400', later(6), 'cost-row'),
      ]);

      expect(basis.toFixed(2)).toBe('10000.00');
    });

    it('leaves out the rows of an earlier acquisition of the same car', () => {
      const basis = costBasisOfCurrentCycle([
        row('PURCHASE', '8000', later(-2000)),
        row('ADJUSTMENT', '900', later(-1000)),
        row('SALE', '-12000', later(-500)),
        row('PURCHASE', '10000', receivedAt),
        row('ADJUSTMENT', '250', later(1)),
      ]);

      expect(basis.toFixed(2)).toBe('10250.00');
    });

    it('starts a new cycle at the take-back of a reversed sale', () => {
      const basis = costBasisOfCurrentCycle([
        row('PURCHASE', '10000', later(-100)),
        row('SALE', '-12000', later(-50)),
        row('SALE', '12000', receivedAt, 'sale-row'),
        row('ADJUSTMENT', '10000', receivedAt),
      ]);

      expect(basis.toFixed(2)).toBe('10000.00');
    });

    it('counts every row without a recorded acquisition and is zero without rows', () => {
      expect(
        costBasisOfCurrentCycle([row('ADJUSTMENT', '100', receivedAt)]).toFixed(
          2,
        ),
      ).toBe('100.00');
      expect(costBasisOfCurrentCycle([]).toFixed(2)).toBe('0.00');
    });
  });
});
