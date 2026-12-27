import type { Prisma } from '@prisma/client';
import { firstVendorArticleNumbers } from './purchase-order-document.data.js';

/** The supplier's part number per catalog item of an order, as the PDF and the order file print it. */
export async function loadSupplierNumbers(
  db: Prisma.TransactionClient,
  tenantId: string,
  order: { vendor_id: string; items: readonly { catalog_item_id: string }[] },
) {
  const articles = await db.vendorArticle.findMany({
    where: {
      tenant_id: tenantId,
      vendor_id: order.vendor_id,
      catalog_item_id: { in: order.items.map((i) => i.catalog_item_id) },
      // AUT-3712: links remembered from a receipt have no number yet.
      vendor_article_no: { not: '' },
    },
    orderBy: { createdAt: 'asc' },
    select: { catalog_item_id: true, vendor_article_no: true },
  });
  return firstVendorArticleNumbers(articles);
}
