import type { Prisma } from '@prisma/client';
import { isAbandonedSupplierLine } from '../sales/counter-parts/counter-parts.helpers.js';
import type { PurchaseOrderSalesLinkDto } from './dto/purchase-order-response.dto.js';

/** AUT-4512: the counter order a supplier line was ordered for. */
export const SALES_LINK_SELECT = {
  id: true,
  order_number: true,
  status: true,
  customer: {
    select: {
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  },
} satisfies Prisma.SalesOrderSelect;

type SalesLinkRow = Prisma.SalesOrderGetPayload<{
  select: typeof SALES_LINK_SELECT;
}>;

function customerName(customer: SalesLinkRow['customer']): string {
  if (customer.type === 'COMPANY' && customer.company_name) {
    return customer.company_name;
  }
  return `${customer.first_name} ${customer.last_name}`.trim();
}

function toSalesLink(item: {
  sales_order?: SalesLinkRow | null;
  catalog_item_id?: string;
  sales_order_item?: { catalog_item_id: string | null } | null;
  sales_cancel_decision?: PurchaseOrderSalesLinkDto['decision'];
}): PurchaseOrderSalesLinkDto | null {
  const order = item.sales_order;
  if (!order) return null;
  return {
    salesOrderId: order.id,
    salesOrderNumber: order.order_number,
    customerName: customerName(order.customer),
    lineCancelled: isAbandonedSupplierLine({
      catalog_item_id: item.catalog_item_id ?? '',
      sales_order_item: item.sales_order_item ?? null,
      sales_order: order,
    }),
    decision: item.sales_cancel_decision ?? null,
  };
}

export function withSalesLinks<
  T extends {
    items: Array<{
      sales_order?: SalesLinkRow | null;
      catalog_item_id?: string;
      sales_order_item?: { catalog_item_id: string | null } | null;
      sales_cancel_decision?: PurchaseOrderSalesLinkDto['decision'];
    }>;
  },
>(order: T) {
  return {
    ...order,
    items: (order.items ?? []).map(
      ({ sales_order, sales_order_item, ...item }) => ({
        ...item,
        sales_link: toSalesLink({ sales_order, sales_order_item, ...item }),
      }),
    ),
  };
}
