import { CreditNoteStatus, Prisma } from '@prisma/client';
import { halfUpTax } from '../../invoices/invoice-snapshot-v2.js';

import Decimal = Prisma.Decimal;

/**
 * Goods credited after billing, on every invoice of the line, released or not. A price reduction has quantity 0; a
 * billing error leaves the goods with the customer.
 */
export const CREDITED_GOODS_SELECT = {
  invoice_item: {
    select: {
      credit_note_items: {
        where: {
          credit_note: {
            status: CreditNoteStatus.FINALIZED,
            billing_error: false,
          },
        },
        select: { quantity: true },
      },
    },
  },
} as const satisfies Prisma.InvoiceDeliveryLineSelect;

/** What the functions below need of a delivery line. */
export const OPEN_DELIVERY_LINE_SELECT = {
  quantity: true,
  net_amount: true,
  tax_rate: true,
  returns: { select: { quantity: true } },
  invoice_links: { select: CREDITED_GOODS_SELECT },
} as const satisfies Prisma.SalesDeliveryLineSelect;

interface CreditedLink {
  invoice_item: { credit_note_items: readonly { quantity: Decimal }[] };
}

interface QuantityLine {
  quantity: Decimal;
  returns: readonly { quantity: Decimal }[];
  invoice_links: readonly CreditedLink[];
}

interface NetLine extends QuantityLine {
  net_amount: Decimal;
}

interface OpenDeliveryLine extends NetLine {
  tax_rate: Decimal;
}

const sumOf = (rows: readonly { quantity: Decimal }[]): Decimal =>
  rows.reduce((sum, row) => sum.add(row.quantity), new Decimal(0));

/** Goods credited on the invoice item of this link. */
export const creditedGoodsOf = (link: CreditedLink): Decimal =>
  sumOf(link.invoice_item.credit_note_items);

/** What came back of the line before billing. */
export const returnedQuantityOf = (
  line: Pick<QuantityLine, 'returns'>,
): Decimal => sumOf(line.returns);

/** AUT-4534: delivered minus returned before billing, minus credited as returned after it (AUT-4541). */
export function openQuantityOf(line: QuantityLine): Decimal {
  return line.invoice_links.reduce(
    (open, link) => open.sub(creditedGoodsOf(link)),
    line.quantity.sub(returnedQuantityOf(line)),
  );
}

/** Always from the frozen net and the whole open quantity, so several returns never add up rounding differences. */
export function openNetOf(line: NetLine): Decimal {
  return line.net_amount
    .mul(openQuantityOf(line))
    .div(line.quantity)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** VAT once per rate on the summed open net, lowest rate first. */
export function openTotalsByRate(
  lines: readonly OpenDeliveryLine[],
): { rate: string; net: Decimal; tax: Decimal }[] {
  const netByRate = new Map<string, Decimal>();
  for (const line of lines) {
    const rate = line.tax_rate.toFixed(2);
    const before = netByRate.get(rate) ?? new Decimal(0);
    netByRate.set(rate, before.add(openNetOf(line)));
  }
  return [...netByRate]
    .map(([rate, net]) => ({
      rate,
      net,
      tax: halfUpTax(net, new Decimal(rate)),
    }))
    .sort((left, right) => Number(left.rate) - Number(right.rate));
}

/** Open amounts as the collective invoice adds them up. */
export function openTotals(lines: readonly OpenDeliveryLine[]): {
  net: Decimal;
  tax: Decimal;
  gross: Decimal;
} {
  let net = new Decimal(0);
  let tax = new Decimal(0);
  for (const row of openTotalsByRate(lines)) {
    net = net.add(row.net);
    tax = tax.add(row.tax);
  }
  return { net, tax, gross: net.add(tax) };
}
