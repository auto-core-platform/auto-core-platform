import { Prisma } from '@prisma/client';
import {
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from '../invoices/invoice-snapshot-v2.js';

/** What the order has at one VAT rate. `net` is the invoice's net; a vehicle sale names none. */
export type RateGross = {
  rate: Prisma.Decimal;
  gross: Prisma.Decimal;
  net?: Prisma.Decimal;
};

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

/**
 * AUT-4724: what the earlier down payments leave of each rate, for the one that completes the order. Splitting it
 * in proportion again could miss the invoice by a cent. Null when the order changed so much that no such rest
 * exists.
 */
export function splitRest(
  order: readonly RateGross[],
  taken: readonly DownPaymentPart[],
): DownPaymentPart[] | null {
  const rest = order.map(({ rate, gross, net }) => {
    const earlier = taken.filter((part) => part.rate.eq(rate));
    return {
      rate,
      gross: earlier.reduce((left, part) => left.sub(part.gross), gross),
      net: net && earlier.reduce((left, part) => left.sub(part.net), net),
    };
  });
  const fits = (part: (typeof rest)[number]): part is DownPaymentPart =>
    part.net !== undefined && part.net.gte(0) && part.gross.gte(part.net);
  const rated = taken.every((part) =>
    order.some(({ rate }) => rate.eq(part.rate)),
  );
  return rated && rest.every(fits)
    ? rest.filter((part) => part.gross.gt(0))
    : null;
}

/** AUT-4724: net and gross per VAT rate as the invoice of these lines gets them, lowest rate first. */
export function totalsByRate(
  lines: readonly InvoiceBilledLineInput[],
): RateGross[] {
  const rates = new Map(
    lines.map((line) => [line.taxRate.toFixed(2), line.taxRate]),
  );
  return [...rates.values()]
    .sort((a, b) => a.comparedTo(b))
    .map((rate) => {
      const totals = computeStandardInvoiceTotals(
        lines.filter((line) => line.taxRate.eq(rate)),
      );
      return { rate, gross: totals.totalGross, net: totals.totalNet };
    });
}
