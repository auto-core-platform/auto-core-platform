/**
 * AUT-3712: a booked goods receipt remembers what the supplier charged for a part. Without a known
 * article link one is created with an empty supplier number, which the parts clerk can fill in.
 */
import type { Prisma } from '@prisma/client';
import type { ValidatedAggregatedReceiptItem } from './purchase-receipt.helpers.js';
import { deliveryUnitCost } from './purchase-receipt-cost.helpers.js';

const DAY_MS = 86_400_000;

export async function rememberVendorCosts(
  tx: Prisma.TransactionClient,
  order: { tenantId: string; vendorId: string },
  items: ValidatedAggregatedReceiptItem[],
  lineById: ReadonlyMap<
    string,
    {
      catalog_item_id: string;
      unit_cost: Prisma.Decimal | null;
      cost_estimated?: boolean;
    }
  >,
  /** The delivery day of the receipt, at midnight UTC. */
  receivedOn: Date,
): Promise<void> {
  const costs = new Map<string, Prisma.Decimal>();
  for (const { poItem, received } of items) {
    const line = lineById.get(poItem.id);
    // An estimate is not the supplier's price; a free delivery is none either.
    if (!line || (line.cost_estimated && received.unitCost === undefined)) {
      continue;
    }
    const cost = deliveryUnitCost(line.unit_cost, received.unitCost);
    if (cost && Number(cost) > 0) costs.set(line.catalog_item_id, cost);
  }

  const nextDay = new Date(receivedOn.getTime() + DAY_MS);
  // Sorted, so concurrent receipts take the row locks in the same order.
  for (const [catalogItemId, cost] of [...costs].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const link = {
      tenant_id: order.tenantId,
      vendor_id: order.vendorId,
      catalog_item_id: catalogItemId,
    };
    const price = { last_cost: cost, last_cost_at: receivedOn };
    // A delivery booked late does not replace the price of a later day.
    const updated = await tx.vendorArticle.updateMany({
      where: {
        ...link,
        OR: [{ last_cost_at: null }, { last_cost_at: { lt: nextDay } }],
      },
      data: price,
    });
    if (
      updated.count === 0 &&
      !(await tx.vendorArticle.findFirst({
        where: link,
        select: { id: true },
      }))
    ) {
      await tx.vendorArticle.createMany({
        data: [{ ...link, vendor_article_no: '', ...price }],
        skipDuplicates: true,
      });
    }
  }
}
