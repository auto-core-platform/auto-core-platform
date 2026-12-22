import { Prisma } from '@prisma/client';
import {
  costBasis,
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
      posting_date: at(day),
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
        const purchase = taxPurchasePrice(firstCycle, at(1));
        expect(purchase?.toFixed(2)).toBe('10000.00');
        expect(vat(sale, purchase!.toString(), country)).toBe(expected);
      },
    );

    it('keeps the purchase price after take-back, for a split and for a legacy combined row', () => {
      const split = [
        ...sold,
        takenBack,
        row('PURCHASE', '10000', 5, 's1'),
        row('ADJUSTMENT', '2400', 5, 's1'),
      ];
      const legacy = [
        ...sold,
        takenBack,
        row('ADJUSTMENT', '12400', 5, 's1'),
      ];
      for (const entries of [split, legacy]) {
        expect(taxPurchasePrice(entries, at(5))?.toFixed(2)).toBe('10000.00');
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
      expect(
        taxPurchasePrice([row('ADJUSTMENT', '500', 2)], at(1)),
      ).toBeNull();
      expect(taxPurchasePriceOfSale(sold, 'unknown')).toBeNull();
    });
  });
});
