import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { PartsRequisitionService } from '../../parts-requisition/parts-requisition.service.js';
import { PurchaseService } from '../../purchase/purchase.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { catalogItemId, vendorForItem } from './ui-audit-purchasing.js';

/** AUT-1578: the Fehlteil of a workshop order that parts staff order from the requisition (UIA-WO-11 sits in a tote). */
export const UI_AUDIT_REQUISITION_ORDER = {
  orderKey: 'UIA-WO-11',
  sku: 'AF-1006-BOS',
  quantity: 2,
  unitCost: 16,
  /** Used only when the order has no staging tote yet. */
  fallbackToteCode: 'VIE-TOTE-03',
} as const;

/**
 * One workshop order with a Fehlteil, its parts requisition and a SENT purchase order whose item is linked to
 * the reservation, so ordering from the requisition, receiving into the job tote and the locks on reserved
 * items can be tried locally. The sub-steps commit one by one, so a run resumes where an earlier one stopped
 * and only skips once the reservation is ORDERED and its order SENT.
 */
export async function seedUiAuditRequisitionOrder(
  ctx: UiAuditSeedContext,
  orderIds: Record<string, string>,
): Promise<void> {
  const spec = UI_AUDIT_REQUISITION_ORDER;
  const orderId = orderIds[spec.orderKey];
  if (!orderId) {
    ctx.log('requisition: workshop order missing, skipped');
    return;
  }
  const catalogId = await catalogItemId(ctx, spec.sku);
  let reservation = await findRequisitionReservation(ctx, orderId, catalogId);
  if (isComplete(reservation)) {
    ctx.log('requisition: already present, skipped');
    return;
  }
  const order = await ctx.prisma.workshopOrder.findFirstOrThrow({
    where: { id: orderId, tenant_id: ctx.tenantId },
    select: {
      order_number: true,
      staging_location_id: true,
      vehicle: { select: { make_brand_id: true } },
      tasks: { orderBy: { createdAt: 'asc' }, take: 1, select: { id: true } },
    },
  });
  await ensureStagingTote(ctx, orderId, order.staging_location_id);
  const requisitions = service(ctx, PartsRequisitionService);

  if (!reservation) {
    const taskId = order.tasks[0]?.id;
    const brandId = order.vehicle.make_brand_id;
    if (!taskId || !brandId) {
      throw new Error(
        `Workshop order ${spec.orderKey} has no task or make brand`,
      );
    }
    const lineId = await findOrAddMissingPartLine(
      ctx,
      orderId,
      taskId,
      catalogId,
    );
    await retry(() =>
      requisitions.createRequisitionSheet({
        vehicleMakeBrandId: brandId,
        items: [{ workshopTaskLineItemId: lineId, quantity: spec.quantity }],
      }),
    );
    reservation = await findRequisitionReservation(ctx, orderId, catalogId);
  }
  if (!reservation) throw new Error('Requisition reservation was not created');

  let purchaseOrder = reservation.purchase_order_item?.purchase_order;
  if (!purchaseOrder) {
    const requisitionLine = reservation.requisition_line;
    if (!requisitionLine) throw new Error('Reservation has no requisition');
    const vendorId = await vendorForItem(ctx, spec.sku);
    const created = await retry(() =>
      requisitions.createPurchaseOrderForRequisition(
        requisitionLine.requisition_id,
        {
          vendorId,
          items: [{ reservationId: reservation.id, unitCost: spec.unitCost }],
        },
      ),
    );
    purchaseOrder = {
      id: created.id,
      status: created.status,
      order_number: created.order_number,
    };
  }
  if (purchaseOrder.status === PurchaseOrderStatus.DRAFT) {
    await retry(() =>
      service(ctx, PurchaseService).markAsSent(purchaseOrder.id),
    );
  }
  if (!isComplete(await findRequisitionReservation(ctx, orderId, catalogId))) {
    throw new Error('Requisition reservation is not ORDERED on a SENT order');
  }
  ctx.log(
    `requisition: sent purchase order ${purchaseOrder.order_number} with a reservation for workshop order ${order.order_number}`,
  );
}

type RequisitionReservation = Awaited<
  ReturnType<typeof findRequisitionReservation>
>;

function findRequisitionReservation(
  ctx: UiAuditSeedContext,
  orderId: string,
  catalogId: string,
) {
  return ctx.prisma.partsReservation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      kind: PartsReservationKind.REQUISITION,
      workshop_task_line_item: {
        catalog_item_id: catalogId,
        workshop_task: { workshop_order_id: orderId },
      },
    },
    select: {
      id: true,
      status: true,
      requisition_line: { select: { requisition_id: true } },
      purchase_order_item: {
        select: {
          purchase_order: {
            select: { id: true, status: true, order_number: true },
          },
        },
      },
    },
  });
}

function isComplete(reservation: RequisitionReservation): boolean {
  return (
    reservation?.status === PartsReservationStatus.ORDERED &&
    reservation.purchase_order_item?.purchase_order.status ===
      PurchaseOrderStatus.SENT
  );
}

/** A line left by an earlier, interrupted run (no reservation yet) is reused instead of adding a second one. */
async function findOrAddMissingPartLine(
  ctx: UiAuditSeedContext,
  orderId: string,
  taskId: string,
  catalogId: string,
): Promise<string> {
  const open = await ctx.prisma.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      catalog_item_id: catalogId,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      parts_reservations: { none: {} },
      workshop_task: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  return open?.id ?? (await addMissingPartLine(ctx, taskId, catalogId));
}

/** The Fehlteil: a catalog PART line nobody has reserved from stock yet. */
async function addMissingPartLine(
  ctx: UiAuditSeedContext,
  taskId: string,
  catalogId: string,
): Promise<string> {
  const item = await ctx.prisma.catalogItem.findFirstOrThrow({
    where: { id: catalogId, tenant_id: ctx.tenantId },
    select: { sku: true, name: true, retail_price: true },
  });
  const [line] = await ctx.prisma.$transaction([
    ctx.prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: ctx.tenantId,
        workshop_task_id: taskId,
        type: WorkshopLineItemType.PART,
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        item_no: item.sku,
        description: item.name,
        quantity: new Prisma.Decimal(UI_AUDIT_REQUISITION_ORDER.quantity),
        unit_price: item.retail_price,
        catalog_item_id: catalogId,
      },
      select: { id: true },
    }),
    ctx.prisma.workshopTask.updateMany({
      where: { id: taskId, tenant_id: ctx.tenantId },
      data: { line_items_version: { increment: 1 } },
    }),
  ]);
  return line.id;
}

/** Received goods for a reserved line go to the order's tote, so the order needs one. */
async function ensureStagingTote(
  ctx: UiAuditSeedContext,
  orderId: string,
  current: string | null,
): Promise<void> {
  if (current) return;
  const tote = await ctx.prisma.storageLocation.findFirstOrThrow({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      code: UI_AUDIT_REQUISITION_ORDER.fallbackToteCode,
    },
    select: { id: true },
  });
  await ctx.prisma.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: ctx.tenantId },
    data: { staging_location_id: tote.id },
  });
}
