import { NotFoundException } from '@nestjs/common';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  type Prisma,
} from '@prisma/client';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
} from '../purchase-lock.helpers.js';
import { OPEN_ORDER_STATUSES } from './part-cancellation.rules.js';

export const CANCELLATION_LINE_SELECT = {
  id: true,
  purchase_order_id: true,
  quantity: true,
  quantity_received: true,
  catalog_item_id: true,
  catalog_item: {
    select: { sku: true, name: true, unit: true, brand_id: true },
  },
  sales_order_id: true,
  sales_order_item_id: true,
  sales_cancel_decision: true,
  sales_order_item: { select: { catalog_item_id: true } },
  sales_order: { select: { status: true, order_number: true } },
  parts_reservation: {
    select: {
      id: true,
      status: true,
      detached_at: true,
      quantity: true,
      quantity_received: true,
      quantity_consumed: true,
      quantity_staged: true,
      quantity_returned: true,
      requisition_line: { select: { requisition_id: true } },
      workshop_task_line_item: {
        select: {
          id: true,
          workshop_task: {
            select: {
              workshop_order: { select: { id: true, order_number: true } },
            },
          },
        },
      },
    },
  },
  cancellation: true,
  purchase_order: {
    select: {
      id: true,
      order_number: true,
      status: true,
      sent_at: true,
      expected_delivery_date: true,
      vendor_id: true,
      vendor: { select: { name: true, email: true, phone: true } },
    },
  },
} satisfies Prisma.PurchaseOrderItemSelect;

export type CancellationLineRow = Prisma.PurchaseOrderItemGetPayload<{
  select: typeof CANCELLATION_LINE_SELECT;
}>;

export interface CancellationScope {
  tenantId: string;
  siteId: string;
}

type Db = Pick<Prisma.TransactionClient, 'purchaseOrderItem'>;

/** Candidates for the list: lines with an open cancellation, or whose job or customer line may be gone. */
export function loadListCandidates(
  db: Db,
  scope: CancellationScope,
  purchaseOrderId?: string,
): Promise<CancellationLineRow[]> {
  const open = { status: { in: OPEN_ORDER_STATUSES } };
  return db.purchaseOrderItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      purchase_order: {
        site_id: scope.siteId,
        status: { not: PurchaseOrderStatus.CANCELLED },
      },
      ...(purchaseOrderId
        ? { purchase_order_id: purchaseOrderId }
        : {
            OR: [
              {
                cancellation: {
                  is: { closed_at: null, status: { not: null } },
                },
              },
              {
                purchase_order: open,
                parts_reservation: {
                  is: {
                    status: PartsReservationStatus.CANCELLED,
                    detached_at: { not: null },
                  },
                },
              },
              { purchase_order: open, sales_order_id: { not: null } },
            ],
          }),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: CANCELLATION_LINE_SELECT,
  });
}

export async function loadLines(
  db: Db,
  scope: CancellationScope,
  itemIds: readonly string[],
): Promise<CancellationLineRow[]> {
  const rows = await db.purchaseOrderItem.findMany({
    where: {
      tenant_id: scope.tenantId,
      id: { in: [...itemIds] },
      purchase_order: { site_id: scope.siteId },
    },
    orderBy: [{ line_no: 'asc' }, { id: 'asc' }],
    select: CANCELLATION_LINE_SELECT,
  });
  if (rows.length !== new Set(itemIds).size) {
    throw new NotFoundException('Purchase order item not found');
  }
  return rows;
}

/** Locks order and line, then reads the line again so the caller decides on current numbers. */
export async function lockLine(
  tx: Prisma.TransactionClient,
  scope: Parameters<typeof loadLines>[1],
  itemId: string,
) {
  const [found] = await loadLines(tx, scope, [itemId]);
  await lockPurchaseOrderHeader(tx, scope.tenantId, found.purchase_order.id);
  await lockPurchaseOrderItems(tx, scope.tenantId, [itemId]);
  const [line] = await loadLines(tx, scope, [itemId]);
  return line;
}
