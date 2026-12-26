import { Prisma } from '@prisma/client';

export type RateGross = { rate: Prisma.Decimal; gross: Prisma.Decimal };

export type DownPaymentPart = {
  rate: Prisma.Decimal;
  gross: Prisma.Decimal;
  net: Prisma.Decimal;
};

const cents = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** The asked amount: a fixed gross sum, or a share of the order total. */
export function requestedGross(
  input: { amount?: number; percent?: number },
  orderGross: Prisma.Decimal,
): Prisma.Decimal | null {
  if (input.amount !== undefined)
    return cents(new Prisma.Decimal(input.amount));
  if (input.percent !== undefined) {
    return cents(orderGross.mul(input.percent).div(100));
  }
  return null;
}

/**
 * Splits a gross down payment over the VAT rates of the order, in proportion to what the order has at each rate.
 * The last rate takes the rounding rest, so the parts add up to the asked amount.
 */
export function splitByRate(
  gross: Prisma.Decimal,
  order: readonly RateGross[],
): DownPaymentPart[] {
  const taxed = order.filter((part) => part.gross.gt(0));
  const total = taxed.reduce(
    (sum, part) => sum.add(part.gross),
    new Prisma.Decimal(0),
  );
  let rest = gross;
  return taxed
    .map((part, index) => {
      const share =
        index === taxed.length - 1
          ? rest
          : cents(gross.mul(part.gross).div(total));
      rest = rest.sub(share);
      return {
        rate: part.rate,
        gross: share,
        net: cents(share.div(part.rate.div(100).add(1))),
      };
    })
    .filter((part) => part.gross.gt(0));
}

/** Gross sum per VAT rate, lowest rate first. */
export function grossByRate(
  lines: readonly { rate: Prisma.Decimal; gross: Prisma.Decimal }[],
): RateGross[] {
  const byRate = new Map<string, RateGross>();
  for (const line of lines) {
    const key = line.rate.toFixed(2);
    const gross = cents(line.gross).add(byRate.get(key)?.gross ?? 0);
    byRate.set(key, { rate: line.rate, gross });
  }
  return [...byRate.values()].sort((a, b) => a.rate.comparedTo(b.rate));
}
