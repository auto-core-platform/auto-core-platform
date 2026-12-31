import { randomUUID } from 'node:crypto';
import type {
  CatalogItem,
  SalesDeliveryLine,
  SalesOrderItem,
} from '@prisma/client';
import {
  revenueGroupColumns,
  type DefaultRevenueGroups,
  type RevenueGroupRef,
} from '../../finance/default-revenue-groups.helpers.js';
import { roundedLineNet } from '../../invoices/line-net.js';
import { salesOrderLineRevenueGroup } from '../helpers/sales-order-invoice.helpers.js';

export type FrozenDeliveryLine = Omit<SalesDeliveryLine, 'createdAt'>;

export type OrderLineToFreeze = Pick<
  SalesOrderItem,
  | 'id'
  | 'catalog_item_id'
  | 'is_labor'
  | 'description'
  | 'quantity'
  | 'unit_price'
  | 'line_discount_type'
  | 'line_discount_value'
  | 'tax_rate'
> & { catalog_item: Pick<CatalogItem, 'sku' | 'unit'> | null };

/** The order lines in document order as the delivery keeps them: later changes of price or part do not reach them. */
export function freezeDeliveryLines(
  items: readonly OrderLineToFreeze[],
  context: {
    tenantId: string;
    deliveryId: string;
    catalogGroups: ReadonlyMap<string, RevenueGroupRef>;
    defaultGroups: DefaultRevenueGroups;
  },
): FrozenDeliveryLine[] {
  const { tenantId, deliveryId, catalogGroups, defaultGroups } = context;
  return items.map((item, position) => ({
    id: randomUUID(),
    tenant_id: tenantId,
    delivery_id: deliveryId,
    sales_order_item_id: item.id,
    catalog_item_id: item.catalog_item_id,
    position,
    is_labor: item.is_labor,
    part_number: item.catalog_item?.sku ?? null,
    description: item.description,
    quantity: item.quantity,
    unit: item.catalog_item?.unit ?? null,
    unit_price: item.unit_price,
    line_discount_type: item.line_discount_type,
    line_discount_value: item.line_discount_value,
    net_amount: roundedLineNet(item),
    tax_rate: item.tax_rate,
    ...revenueGroupColumns(
      salesOrderLineRevenueGroup(item, catalogGroups, defaultGroups),
    ),
  }));
}
