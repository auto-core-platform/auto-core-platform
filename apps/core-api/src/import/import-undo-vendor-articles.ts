import type { Prisma } from '@prisma/client';
import type { UndoPricePlanItem } from './import-undo-plan.js';

type VendorUndoScope = {
  tenantId: string;
  vendorId: string | undefined;
};

/**
 * Takes back what the price list wrote to the supplier's articles, which purchasing reads before
 * the catalog cost. A value changed since the import (for example by a receipt) stays. Jobs
 * without a snapshot clear the list's values, so the restored catalog cost applies.
 */
export async function restoreVendorArticles(
  tx: Prisma.TransactionClient,
  { tenantId, vendorId }: VendorUndoScope,
  item: UndoPricePlanItem,
): Promise<void> {
  for (const snapshot of item.vendorSnapshots) {
    const where = {
      tenant_id: tenantId,
      vendor_id: snapshot.vendor_id,
      vendor_article_no: snapshot.vendor_article_no,
      catalog_item_id: item.key,
      last_cost: snapshot.written_cost,
    };
    if (snapshot.previous) {
      await tx.vendorArticle.updateMany({
        where,
        // The date of the restored price is unknown.
        data: { ...snapshot.previous, last_cost_at: null },
      });
    } else {
      await tx.vendorArticle.deleteMany({ where });
    }
  }
  const listCosts = item.histories.flatMap((history) =>
    history.new_cost == null ? [] : [history.new_cost],
  );
  if (item.vendorSnapshots.length === 0 && vendorId && listCosts.length > 0) {
    await tx.vendorArticle.updateMany({
      where: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        catalog_item_id: item.key,
        last_cost: { in: listCosts },
      },
      data: { last_cost: null, last_rrp: null, last_cost_at: null },
    });
  }
}
