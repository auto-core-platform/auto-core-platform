import { loadSalesOrderHolds } from '../sales/helpers/sales-order-reservation.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteItemStock } from './inventory-site-stock.js';

/** AUT-3363: adds the sales orders that hold each part at this site. Run after `findStockAtSite` accepted the site. */
export async function withSalesHolds(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
  rows: SiteItemStock[],
) {
  const holds = await loadSalesOrderHolds(prisma, scope);
  return rows.map((row) => ({
    ...row,
    sales_holds: holds
      .filter((hold) => hold.catalog_item_id === row.catalog_item_id)
      .map((hold) => ({
        order_id: hold.order_id,
        order_number: hold.order_number,
        quantity: hold.quantity.toNumber(),
      })),
  }));
}
