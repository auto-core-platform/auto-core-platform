import { Prisma } from '@prisma/client';
import {
  costBasis,
  costBasisOfCurrentCycle,
  marginVatGross,
} from './vehicle-cost.js';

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
