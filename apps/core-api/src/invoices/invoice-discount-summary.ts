import { Prisma } from '@prisma/client';

/** AUT-3334: the discount on the whole invoice, printed as its own row below the lines. */
export type InvoiceDiscountSummary = {
  /** Sum of the line totals, each after its own line discount only. */
  subtotal: string;
  /** What the invoice discount takes off; `subtotal - amount` is the net. */
  amount: string;
  /** Share of each VAT rate, lowest rate first. */
  rates: Array<{ rate: string; amount: string }>;
};

type DiscountedLine = {
  net: string;
  net_before_invoice_discount?: string;
  tax_rate: Prisma.Decimal.Value;
};

/** Only lines the invoice discount reduced carry `net_before_invoice_discount`; without one there is no discount. */
export function summarizeInvoiceDiscount(
  lines: readonly DiscountedLine[],
): InvoiceDiscountSummary | undefined {
  let subtotal = new Prisma.Decimal(0);
  let amount = new Prisma.Decimal(0);
  const byRate = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    const before = new Prisma.Decimal(
      line.net_before_invoice_discount ?? line.net,
    );
    const share = before.sub(line.net);
    subtotal = subtotal.add(before);
    amount = amount.add(share);
    if (share.isZero()) continue;
    const rate = new Prisma.Decimal(line.tax_rate).toFixed(2);
    byRate.set(rate, (byRate.get(rate) ?? new Prisma.Decimal(0)).add(share));
  }
  if (amount.isZero()) return undefined;
  return {
    subtotal: subtotal.toFixed(2),
    amount: amount.toFixed(2),
    rates: [...byRate]
      .sort(([left], [right]) => Number(left) - Number(right))
      .map(([rate, share]) => ({ rate, amount: share.toFixed(2) })),
  };
}
