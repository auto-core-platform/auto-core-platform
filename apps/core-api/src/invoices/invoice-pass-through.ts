import { Prisma } from '@prisma/client';

type Bucket = { rate: string; net: string; tax: string; gross: string };

/**
 * AUT-4550: money paid in the customer's name is part of the totals but of no VAT base. The frozen snapshot
 * keeps it as a 0 % amount, so credit notes and write-offs add up; printed and returned documents show it
 * on its own instead of in the VAT table.
 */
export function presentPassThrough(snapshot: {
  items: ReadonlyArray<{ net: string; non_revenue?: unknown }>;
  tax_breakdown?: Bucket[];
}): { tax_breakdown?: Bucket[]; pass_through_total?: string } {
  const amounts = snapshot.items.filter((item) => item.non_revenue);
  if (amounts.length === 0) return { tax_breakdown: snapshot.tax_breakdown };
  const total = amounts.reduce(
    (sum, item) => sum.add(item.net),
    new Prisma.Decimal(0),
  );
  const tax_breakdown = snapshot.tax_breakdown?.flatMap((bucket) => {
    if (!new Prisma.Decimal(bucket.rate).isZero()) return [bucket];
    const net = new Prisma.Decimal(bucket.net).sub(total);
    return net.isZero()
      ? []
      : [{ ...bucket, net: net.toFixed(2), gross: net.toFixed(2) }];
  });
  return { tax_breakdown, pass_through_total: total.toFixed(2) };
}
