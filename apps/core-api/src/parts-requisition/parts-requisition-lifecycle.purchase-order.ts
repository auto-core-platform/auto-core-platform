import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsRequisitionStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { recordPurchaseCreateAudit } from '../purchase/purchase-order-audit.helpers.js';
import { assertVendorOrderable } from '../purchase/purchase-order-guards.helpers.js';
import { createPurchaseOrderWithAllocatedNumber } from '../purchase/purchase-order-number.util.js';
import { suggestedDeliveryData } from '../purchase/purchase-order-delivery-suggestion.js';
import type { PurchaseOrderWithRelations } from '../purchase/purchase.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type { CreateRequisitionPurchaseOrderDto } from './dto/create-requisition-purchase-order.dto.js';
import { recomputeRequisitionStatus } from './parts-requisition.helpers.js';
import { lockRequisitionReservations } from './parts-requisition-lifecycle.locking.js';
import { lockPurchaseOrderHeader } from '../purchase/purchase-lock.helpers.js';
import { PURCHASE_ORDER_ITEMS_ORDERED } from '../purchase/purchase-order-item-order.js';
import { REQUISITION_SLICE_STATUSES } from './parts-requisition-lifecycle.types.js';
import { validateRequisitionPoItems } from './parts-requisition-lifecycle.validation.js';
import { mapNestedCatalogItemsForHttp } from '../inventory/catalog-item-response.mapper.js';
import { assertCatalogItemsOrderable } from '../inventory/catalog-item-lifecycle.js';

export type RequisitionPurchaseOrderInput =
  CreateRequisitionPurchaseOrderDto & {
    /** Open draft of the same vendor to extend instead of creating an order (AUT-2781). */
    purchaseOrderId?: string;
  };

async function createDraftHeader(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vendorId: string,
): Promise<{ id: string; nextLineNo: number }> {
  const delivery = await suggestedDeliveryData(tx, {
    tenantId,
    siteId,
    vendorId,
  });
  const order = await createPurchaseOrderWithAllocatedNumber(
    tx,
    tenantId,
    new Date(),
    (orderNumber) =>
      tx.purchaseOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vendor_id: vendorId,
          order_number: orderNumber,
          status: PurchaseOrderStatus.DRAFT,
          ...delivery,
        },
        select: { id: true },
      }),
  );
  return { id: order.id, nextLineNo: 0 };
}

/** Locks the draft, so it cannot be sent or deleted while lines are appended (AUT-2781). */
async function lockOpenDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
  vendorId: string,
): Promise<{ id: string; nextLineNo: number }> {
  await lockPurchaseOrderHeader(tx, tenantId, orderId);
  const order = await tx.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      id: true,
      status: true,
      vendor_id: true,
      items: { select: { line_no: true } },
    },
  });
  if (!order) {
    throw new NotFoundException('Purchase order not found');
  }
  if (order.status !== PurchaseOrderStatus.DRAFT) {
    throw new ConflictException(
      'The purchase order is no longer a draft. Please refresh and try again.',
    );
  }
  if (order.vendor_id !== vendorId) {
    throw new UnprocessableEntityException(
      'The draft purchase order belongs to a different vendor.',
    );
  }
  return {
    id: order.id,
    nextLineNo: Math.max(-1, ...order.items.map((item) => item.line_no)) + 1,
  };
}

export async function executeCreateRequisitionPurchaseOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  requisitionIds: readonly string[],
  dto: RequisitionPurchaseOrderInput,
  reservations: Array<{
    id: string;
    quantity: Prisma.Decimal;
    workshop_task_line_item: {
      catalog_item_id: string | null;
    };
  }>,
): Promise<PurchaseOrderWithRelations> {
  const reservationById = new Map(
    reservations.map((reservation) => [reservation.id, reservation]),
  );

  await assertCatalogItemsOrderable(
    tx,
    tenantId,
    reservations.flatMap(
      (reservation) =>
        reservation.workshop_task_line_item.catalog_item_id ?? [],
    ),
  );

  const purchaseOrder = dto.purchaseOrderId
    ? await lockOpenDraft(
        tx,
        tenantId,
        siteId,
        dto.purchaseOrderId,
        dto.vendorId,
      )
    : await createDraftHeader(tx, tenantId, siteId, dto.vendorId);
  const createdItemIds: string[] = [];

  await chunkedPromiseAll(dto.items, async (item) => {
    const reservation = reservationById.get(item.reservationId);
    if (!reservation?.workshop_task_line_item.catalog_item_id) {
      throw new UnprocessableEntityException(
        'Reservation slice has no catalog item.',
      );
    }

    const purchaseOrderItem = await tx.purchaseOrderItem.create({
      data: {
        tenant_id: tenantId,
        purchase_order_id: purchaseOrder.id,
        line_no: purchaseOrder.nextLineNo + dto.items.indexOf(item),
        catalog_item_id: reservation.workshop_task_line_item.catalog_item_id,
        quantity: reservation.quantity,
        unit_cost: item.unitCost,
        quantity_received: 0,
      },
      select: { id: true },
    });

    createdItemIds.push(purchaseOrderItem.id);

    const linked = await tx.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        id: reservation.id,
        purchase_order_item_id: null,
        status: { in: [...REQUISITION_SLICE_STATUSES] },
      },
      data: { purchase_order_item_id: purchaseOrderItem.id },
    });
    if (linked.count !== 1) {
      throw new ConflictException(
        `Reservation slice ${reservation.id} changed while creating the purchase order.`,
      );
    }
  });

  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }

  const created = await tx.purchaseOrder.findFirst({
    where: { id: purchaseOrder.id, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: true,
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: { catalog_item: true },
      },
    },
  });
  if (!created) {
    throw new NotFoundException('Purchase order not found');
  }
  if (!dto.purchaseOrderId) {
    await recordPurchaseCreateAudit(tx, 'PurchaseOrder', [created]);
  }
  await recordPurchaseCreateAudit(
    tx,
    'PurchaseOrderItem',
    created.items.filter((item) => createdItemIds.includes(item.id)),
  );
  return mapNestedCatalogItemsForHttp(created);
}

async function assertRequisitionOrderable(
  tx: Prisma.TransactionClient,
  tenantId: string,
  requisitionId: string,
): Promise<void> {
  const requisition = await tx.partsRequisition.findFirst({
    where: { id: requisitionId, tenant_id: tenantId },
    select: { id: true, status: true },
  });
  if (!requisition) {
    throw new NotFoundException('Parts requisition not found');
  }
  if (
    requisition.status === PartsRequisitionStatus.CANCELLED ||
    requisition.status === PartsRequisitionStatus.COMPLETED
  ) {
    throw new UnprocessableEntityException(
      'A terminal parts requisition cannot create a purchase order.',
    );
  }
}

export async function executeCreatePurchaseOrderForRequisition(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  requisitionIds: readonly string[],
  dto: RequisitionPurchaseOrderInput,
): Promise<PurchaseOrderWithRelations> {
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');

  for (const requisitionId of requisitionIds) {
    await assertRequisitionOrderable(tx, tenantId, requisitionId);
  }

  const reservationIds = dto.items.map((item) => item.reservationId);
  const reservations = await tx.partsReservation.findMany({
    where: { tenant_id: tenantId, id: { in: reservationIds } },
    select: {
      id: true,
      quantity: true,
      status: true,
      kind: true,
      purchase_order_item_id: true,
      requisition_line: { select: { requisition_id: true } },
      workshop_task_line_item: {
        select: {
          catalog_item_id: true,
          workshop_task: {
            select: {
              workshop_order: { select: { site_id: true } },
            },
          },
        },
      },
    },
    orderBy: { id: 'asc' },
  });
  if (reservations.length !== reservationIds.length) {
    throw new UnprocessableEntityException(
      'One or more reservation slices were not found.',
    );
  }

  await lockRequisitionReservations(tx, tenantId, reservationIds);

  const vendor = await tx.vendor.findFirst({
    where: { id: dto.vendorId, tenant_id: tenantId },
    include: { supportedBrands: true },
  });
  assertVendorOrderable(vendor);

  await validateRequisitionPoItems(
    tx,
    tenantId,
    siteId,
    requisitionIds,
    dto.items,
    vendor,
    reservations,
    dto.confirmOtherBrands,
  );

  return executeCreateRequisitionPurchaseOrder(
    tx,
    tenantId,
    siteId,
    requisitionIds,
    dto,
    reservations,
  );
}
