import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import type { CheckDirectReceiptResponseDto } from './direct-receipt.dto.js';

/** Order states that can still take goods. */
export const OPEN_ORDER_STATUSES = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

export interface DirectReceiptCheckScope {
  tenantId: string;
  siteId: string;
  vendorId: string;
  deliveryNoteNumber?: string;
  catalogItemIds: string[];
}

type Db = Pick<
  Prisma.TransactionClient,
  'purchaseReceipt' | 'purchaseOrderItem'
>;

/** A booked, not reversed receipt of this supplier with the same delivery note number (any site). */
async function findDuplicate(
  db: Db,
  scope: DirectReceiptCheckScope,
): Promise<CheckDirectReceiptResponseDto['duplicate']> {
  const number = scope.deliveryNoteNumber?.trim();
  if (!number) return null;
  const receipt = await db.purchaseReceipt.findFirst({
    where: {
      tenant_id: scope.tenantId,
      reversed_at: null,
      delivery_note_number: { equals: number, mode: 'insensitive' },
      purchase_order: { vendor_id: scope.vendorId },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      received_on: true,
      purchase_order: { select: { id: true, order_number: true } },
    },
  });
  if (!receipt) return null;
  return {
    purchaseOrderId: receipt.purchase_order.id,
    orderNumber: receipt.purchase_order.order_number,
    receivedOn: receipt.received_on.toISOString().slice(0, 10),
  };
}

/** Lines of open orders of this supplier and site that still wait for one of these parts, oldest order first. */
async function findOpenLines(
  db: Db,
  scope: DirectReceiptCheckScope,
): Promise<CheckDirectReceiptResponseDto['openLines']> {
  const items = await db.purchaseOrderItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: { in: scope.catalogItemIds },
      purchase_order: {
        vendor_id: scope.vendorId,
        site_id: scope.siteId,
        status: { in: OPEN_ORDER_STATUSES },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      catalog_item_id: true,
      quantity: true,
      quantity_received: true,
      unit_cost: true,
      sales_order_item_id: true,
      sales_order: { select: { order_number: true } },
      purchase_order: { select: { id: true, order_number: true } },
      parts_reservation: {
        select: {
          workshop_task_line_item: {
            select: {
              workshop_task: {
                select: {
                  workshop_order: { select: { order_number: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  return items
    .filter((item) => item.quantity.gt(item.quantity_received))
    .map((item) => ({
      catalogItemId: item.catalog_item_id,
      purchaseOrderItemId: item.id,
      purchaseOrderId: item.purchase_order.id,
      orderNumber: item.purchase_order.order_number,
      openQuantity: item.quantity.sub(item.quantity_received).toNumber(),
      jobOrderNumber:
        item.parts_reservation?.workshop_task_line_item.workshop_task
          .workshop_order.order_number ?? null,
      salesOrderNumber: item.sales_order_item_id
        ? (item.sales_order?.order_number ?? '')
        : null,
      unitCost: item.unit_cost?.toNumber() ?? null,
    }));
}

export async function checkDirectReceipt(
  db: Db,
  scope: DirectReceiptCheckScope,
): Promise<CheckDirectReceiptResponseDto> {
  const [duplicate, openLines] = await Promise.all([
    findDuplicate(db, scope),
    findOpenLines(db, scope),
  ]);
  return { duplicate, openLines };
}
