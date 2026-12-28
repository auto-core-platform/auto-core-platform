import { InvoiceLineKind, Prisma } from '@prisma/client';
import {
  computeStandardInvoiceTotals,
  coreTax,
  type InvoiceBilledLineInput,
} from '../invoices/invoice-snapshot-v2.js';

/** What the order has at one VAT rate. `net` is the invoice's net; a vehicle sale names none. */
export type RateGross = {
  rate: Prisma.Decimal;
  gross: Prisma.Decimal;
  net?: Prisma.Decimal;
  /** AUT-644: VAT on the value of old parts, part of `gross` but not VAT on `net`. */
  coreTax?: Prisma.Decimal;
};

export type DownPaymentPart = {
  rate: Prisma.Decimal;
  gross: Prisma.Decimal;
  net: Prisma.Decimal;
  coreTax?: Prisma.Decimal;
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
      const core = part.coreTax?.gt(0)
        ? cents(share.mul(part.coreTax).div(part.gross))
        : undefined;
      return {
        rate: part.rate,
        gross: share,
        net: cents(share.sub(core ?? 0).div(part.rate.div(100).add(1))),
        ...(core && { coreTax: core }),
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
  const rest = order.map(({ rate, gross, net, coreTax: core }) => {
    const earlier = taken.filter((part) => part.rate.eq(rate));
    return {
      rate,
      gross: earlier.reduce((left, part) => left.sub(part.gross), gross),
      net: net && earlier.reduce((left, part) => left.sub(part.net), net),
      ...(core?.gt(0) && {
        coreTax: earlier.reduce(
          (left, part) => left.sub(part.coreTax ?? 0),
          core,
        ),
      }),
    };
  });
  const fits = (part: (typeof rest)[number]): part is DownPaymentPart =>
    part.net !== undefined &&
    part.net.gte(0) &&
    (part.coreTax?.gte(0) ?? true) &&
    part.gross.sub(part.coreTax ?? 0).gte(part.net);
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
      const rated = lines.filter((line) => line.taxRate.eq(rate));
      const totals = computeStandardInvoiceTotals(rated);
      const core = rated.reduce(
        (sum, line) => sum.add(coreTax(line.coreValueNet, rate)),
        new Prisma.Decimal(0),
      );
      return {
        rate,
        gross: totals.totalGross,
        net: totals.totalNet,
        ...(core.gt(0) && { coreTax: core }),
      };
    });
}

/**
 * The lines of a down payment invoice, one per rate. A margin line carries its gross price and shows no VAT. The
 * VAT on old parts gets its own line, as on the invoice, so it is shown and booked as VAT (AUT-4724).
 */
export function downPaymentLines(
  parts: readonly DownPaymentPart[],
  margin: boolean,
) {
  const lines = parts.flatMap((part) => {
    const gross = part.gross.sub(part.coreTax ?? 0);
    const priced = {
      line_kind: null as InvoiceLineKind | null,
      unit_price: margin ? gross : part.net,
      gross_unit_price: margin ? null : gross,
      line_total: margin ? gross : part.net,
      core_value_net: null as Prisma.Decimal | null,
      tax_rate: part.rate,
    };
    if (!part.coreTax?.gt(0)) return [priced];
    const zero = new Prisma.Decimal(0);
    const core = {
      line_kind: InvoiceLineKind.ALTTEIL_VAT,
      unit_price: zero,
      gross_unit_price: null,
      line_total: zero,
      // Every cent of VAT has a value that rounds to it, as the rate is below 100 %.
      core_value_net: cents(part.coreTax.div(part.rate.div(100))),
      tax_rate: part.rate,
    };
    return [priced, core];
  });
  return lines.map((line, position) => ({ ...line, position }));
}
