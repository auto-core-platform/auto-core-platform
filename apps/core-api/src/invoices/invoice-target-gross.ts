import { DiscountType, Prisma } from '@prisma/client';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from './invoice-snapshot-v2.js';

/** VAT rounding and the split over the lines move the gross by a few cents at most. */
const SEARCH_WINDOW_CENTS = 50;

export type TargetGrossDiscount = {
  type: DiscountType | null;
  value: Prisma.Decimal | null;
  agreedGross: Prisma.Decimal | null;
};

const centsToMoney = (cents: number) => new Prisma.Decimal(cents).div(100);

/**
 * AUT-4064: the invoice discount (EUR, net) that makes the invoice's own total calculation give
 * `targetGross`. VAT is rounded per rate, so no discount reaches some amounts: then the closest one is
 * taken and `agreedGross` tells the calculation to put the leftover cent into the rounding row.
 */
export function resolveTargetGrossDiscount(
  lines: readonly InvoiceBilledLineInput[],
  targetGross: Prisma.Decimal.Value,
): TargetGrossDiscount {
  const target = new Prisma.Decimal(targetGross);
  const grossAt = (cents: number) =>
    computeStandardInvoiceTotals(
      lines,
      cents > 0 ? DiscountType.FLAT_AMOUNT : null,
      cents > 0 ? centsToMoney(cents) : null,
    ).totalGross;

  const full = grossAt(0);
  if (target.gt(full)) {
    throw new UnprocessableEntityException({
      code: 'INVOICE_DISCOUNT_TARGET_TOO_HIGH',
      message: 'The final price is above the total without a discount.',
      max: full.toFixed(2),
    });
  }
  if (target.eq(full)) return { type: null, value: null, agreedGross: null };

  const maxCents = lines
    .reduce(
      (sum, line) => sum.add(line.quantity.mul(line.unitPrice)),
      new Prisma.Decimal(0),
    )
    .mul(100)
    .floor()
    .toNumber();
  // The gross falls as the discount grows: find where it passes the target, then look around it.
  let low = 0;
  let high = maxCents;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (grossAt(middle).gt(target)) low = middle + 1;
    else high = middle;
  }

  let best = { cents: 0, gap: full.sub(target).abs() };
  const from = Math.max(1, low - SEARCH_WINDOW_CENTS);
  const to = Math.min(maxCents, low + SEARCH_WINDOW_CENTS);
  for (let cents = from; cents <= to && !best.gap.isZero(); cents += 1) {
    const gap = grossAt(cents).sub(target).abs();
    if (gap.lt(best.gap)) best = { cents, gap };
  }
  return {
    type: best.cents > 0 ? DiscountType.FLAT_AMOUNT : null,
    value: best.cents > 0 ? centsToMoney(best.cents) : null,
    agreedGross: best.gap.isZero() ? null : target,
  };
}
