import { Prisma } from '@prisma/client';

type Bucket = { rate: string; net: string; tax: string; gross: string };

type Item = { net: string; non_revenue?: unknown };

const sumNet = (items: readonly Item[]) =>
  items.reduce((sum, item) => sum.add(item.net), new Prisma.Decimal(0));

/**
 * AUT-4550/4555: money paid in the customer's name and NoVA are part of the totals but of no VAT base. The
 * frozen snapshot keeps them as 0 % amounts, so credit notes and write-offs add up; printed and returned
 * documents show each on its own instead of in the VAT table.
 */
export function presentPassThrough(snapshot: {
  items: ReadonlyArray<Item>;
  tax_breakdown?: Bucket[];
}): {
  tax_breakdown?: Bucket[];
  pass_through_total?: string;
  nova_total?: string;
} {
  const amounts = snapshot.items.filter((item) => item.non_revenue);
  if (amounts.length === 0) return { tax_breakdown: snapshot.tax_breakdown };
  const total = sumNet(amounts);
  const tax_breakdown = snapshot.tax_breakdown?.flatMap((bucket) => {
    if (!new Prisma.Decimal(bucket.rate).isZero()) return [bucket];
    const net = new Prisma.Decimal(bucket.net).sub(total);
    return net.isZero()
      ? []
      : [{ ...bucket, net: net.toFixed(2), gross: net.toFixed(2) }];
  });
  const nova = amounts.filter((item) => item.non_revenue === 'NOVA');
  const passThrough = amounts.filter((item) => item.non_revenue !== 'NOVA');
  return {
    tax_breakdown,
    ...(passThrough.length
      ? { pass_through_total: sumNet(passThrough).toFixed(2) }
      : {}),
    ...(nova.length ? { nova_total: sumNet(nova).toFixed(2) } : {}),
  };
}
