import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PURCHASE_ORDER_ITEMS_ORDERED } from '../purchase-order-item-order.js';
import { JOB_RESERVATION_SELECT } from '../purchase-order-job-reservation.mapper.js';
import { loadSupplierNumbers } from '../purchase-order-supplier-numbers.js';
import type { OrderRow } from './order-file.format.js';
import type {
  LineSnapshot,
  OrderLineRef,
  OrderType,
} from './order-file.lines.js';

type Db = Prisma.TransactionClient;

export interface OrderSource {
  id: string;
  lineNumber: number;
  brandId: number | null;
  brandName: string | null;
  partNumber: string;
  quantity: string;
  description: string;
  unit: string;
  reference: string;
}

export type OrderFileLine = OrderSource & OrderLineRef;

export function orderTypesOf(value: unknown): OrderType[] {
  return Array.isArray(value) ? (value as OrderType[]) : [];
}

export function toSnapshot(value: unknown): LineSnapshot {
  return value as LineSnapshot;
}

export async function loadOrder(
  db: Db,
  tenantId: string,
  siteId: string,
  id: string,
) {
  const order = await db.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: true,
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: {
          catalog_item: { include: { brand: true } },
          parts_reservation: { select: JOB_RESERVATION_SELECT },
        },
      },
    },
  });
  if (!order) throw new NotFoundException('Purchase Order not found');
  const supplierNumbers = await loadSupplierNumbers(db, tenantId, order);
  const lines: OrderFileLine[] = order.items.map((item, index) => ({
    id: item.id,
    lineNumber: index + 1,
    brandId: item.catalog_item.brand_id,
    brandName: item.catalog_item.brand?.name ?? null,
    partNumber: (
      supplierNumbers.get(item.catalog_item_id) || item.catalog_item.sku
    ).trim(),
    quantity: item.quantity.toString(),
    description: item.catalog_item.name,
    unit: item.catalog_item.unit,
    reference:
      item.parts_reservation?.workshop_task_line_item.workshop_task
        .workshop_order.order_number ?? '',
  }));
  return { order, lines };
}

export type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>;

export function loadSettings(db: Db, tenantId: string, vendorId: string) {
  return db.vendorOrderSetting.findMany({
    where: { tenant_id: tenantId, vendor_id: vendorId },
    include: { format: true, brand: true },
    orderBy: { createdAt: 'asc' },
  });
}

export type LoadedSetting = Awaited<ReturnType<typeof loadSettings>>[number];

export function toRows(
  loaded: LoadedOrder,
  lines: readonly OrderFileLine[],
  setting: Pick<LoadedSetting, 'customer_number' | 'order_types'> | undefined,
): OrderRow[] {
  const { order } = loaded;
  const code =
    orderTypesOf(setting?.order_types).find((t) => t.name === order.order_type)
      ?.code ?? '';
  return lines.map((line) => ({
    customerNumber:
      setting?.customer_number || order.vendor.own_customer_number || '',
    orderNumber: order.order_number,
    lineNumber: String(line.lineNumber),
    partNumber: line.partNumber,
    quantity: line.quantity,
    unit: line.unit,
    orderType: code,
    wantedDate: order.expected_delivery_date,
    reference: line.reference,
    description: line.description,
  }));
}
