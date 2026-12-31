import { Prisma } from '@prisma/client';
import { halfUpTax } from '../../invoices/invoice-snapshot-v2.js';

import Decimal = Prisma.Decimal;

/** What the functions below need of a delivery line. */
export const OPEN_DELIVERY_LINE_SELECT = {
  quantity: true,
  net_amount: true,
  tax_rate: true,
  returns: { select: { quantity: true } },
} as const satisfies Prisma.SalesDeliveryLineSelect;

interface QuantityLine {
  quantity: Decimal;
  returns: readonly { quantity: Decimal }[];
}

interface NetLine extends QuantityLine {
  net_amount: Decimal;
}

interface OpenDeliveryLine extends NetLine {
  tax_rate: Decimal;
}

/** AUT-4534: delivered minus returned before billing. */
export function openQuantityOf(line: QuantityLine): Decimal {
  return line.returns.reduce(
    (open, returned) => open.sub(returned.quantity),
    line.quantity,
  );
}

/** Always from the frozen net and the whole open quantity, so several returns never add up rounding differences. */
export function openNetOf(line: NetLine): Decimal {
  return line.net_amount
    .mul(openQuantityOf(line))
    .div(line.quantity)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Open amounts as the collective invoice adds them up: VAT once per rate on the summed open net. */
export function openTotals(lines: readonly OpenDeliveryLine[]): {
  net: Decimal;
  tax: Decimal;
  gross: Decimal;
} {
  const netByRate = new Map<string, Decimal>();
  for (const line of lines) {
    const rate = line.tax_rate.toFixed(2);
    const before = netByRate.get(rate) ?? new Decimal(0);
    netByRate.set(rate, before.add(openNetOf(line)));
  }
  let net = new Decimal(0);
  let tax = new Decimal(0);
  for (const [rate, rateNet] of netByRate) {
    net = net.add(rateNet);
    tax = tax.add(halfUpTax(rateNet, new Decimal(rate)));
  }
  return { net, tax, gross: net.add(tax) };
}
