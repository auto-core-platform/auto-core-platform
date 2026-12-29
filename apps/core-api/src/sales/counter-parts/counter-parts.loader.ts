import { LocationType, type Prisma } from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import { sellableSiteStockWhere } from '../../inventory/inventory-site-stock.js';

export const COUNTER_ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  site_id: true,
  createdAt: true,
  invoice: { select: { id: true } },
  customer: {
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
      email: true,
      phone: true,
      contact_email_ok: true,
      preferred_language: true,
      salutation: true,
      title: true,
      title_suffix: true,
      letter_salutation: true,
    },
  },
  items: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      catalog_item_id: true,
      description: true,
      quantity: true,
      catalog_item: {
        select: {
          sku: true,
          name: true,
          unit: true,
          cost_price: true,
          brand_id: true,
        },
      },
      reservations: { select: { quantity: true } },
      picks: {
        select: {
          quantity: true,
          released_quantity: true,
          consumed_quantity: true,
          createdAt: true,
          pick_location: { select: { code: true, name: true } },
        },
      },
      purchase_order_items: {
        select: {
          catalog_item_id: true,
          quantity: true,
          quantity_received: true,
          sales_cancel_decision: true,
          purchase_order: {
            select: {
              id: true,
              status: true,
              sent_at: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.SalesOrderSelect;

export type CounterOrder = Prisma.SalesOrderGetPayload<{
  select: typeof COUNTER_ORDER_SELECT;
}>;

type StockClient = Pick<Prisma.TransactionClient, 'inventoryStock'>;

/** Free (unreserved) sellable stock of the site per article. */
export async function loadFreeStock(
  client: StockClient,
  atpService: AtpService,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
): Promise<Map<string, Prisma.Decimal>> {
  const stocks = await client.inventoryStock.findMany({
    where: {
      ...sellableSiteStockWhere(scope),
      site_id: scope.siteId,
      location: { type: LocationType.bin, is_system: false, deletedAt: null },
    },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });
  const free = new Map<string, Prisma.Decimal>();
  for (const stock of stocks) {
    const { quantityAvailable } = atpService.sumAtp(
      [
        {
          id: stock.id,
          locationId: stock.location_id,
          quantity_on_hand: stock.quantity_on_hand,
          quantity_reserved: stock.quantity_reserved,
        },
      ],
      { operation: 'counter_parts_free_stock', tenantId: scope.tenantId },
    );
    const current = free.get(stock.catalog_item_id);
    free.set(
      stock.catalog_item_id,
      current ? current.add(quantityAvailable) : quantityAvailable,
    );
  }
  return free;
}

export function articleIds(orders: readonly CounterOrder[]): string[] {
  return [
    ...new Set(
      orders.flatMap((order) =>
        order.items.flatMap((item) => item.catalog_item_id ?? []),
      ),
    ),
  ];
}
