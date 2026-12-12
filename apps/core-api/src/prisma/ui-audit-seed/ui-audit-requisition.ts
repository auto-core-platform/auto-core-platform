import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { PartsRequisitionService } from '../../parts-requisition/parts-requisition.service.js';
import { PurchaseService } from '../../purchase/purchase.service.js';
import { service, type UiAuditSeedContext } from './ui-audit-context.js';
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
 * items can be tried locally. A second run adds nothing (the line is found by its requisition reservation).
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
  const existing = await ctx.prisma.partsReservation.count({
    where: {
      tenant_id: ctx.tenantId,
      kind: PartsReservationKind.REQUISITION,
      workshop_task_line_item: {
        catalog_item_id: catalogId,
        workshop_task: { workshop_order_id: orderId },
      },
    },
  });
  if (existing > 0) {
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
  const taskId = order.tasks[0]?.id;
  const brandId = order.vehicle.make_brand_id;
  if (!taskId || !brandId) {
    throw new Error(
      `Workshop order ${spec.orderKey} has no task or make brand`,
    );
  }
  const lineId = await addMissingPartLine(ctx, taskId, catalogId);
  await ensureStagingTote(ctx, orderId, order.staging_location_id);

  const requisitions = service(ctx, PartsRequisitionService);
  const requisition = await requisitions.createRequisitionSheet({
    vehicleMakeBrandId: brandId,
    items: [{ workshopTaskLineItemId: lineId, quantity: spec.quantity }],
  });
  const reservation = await ctx.prisma.partsReservation.findFirstOrThrow({
    where: {
      tenant_id: ctx.tenantId,
      requisition_line: { requisition_id: requisition.id },
    },
    select: { id: true },
  });
  const purchaseOrder = await requisitions.createPurchaseOrderForRequisition(
    requisition.id,
    {
      vendorId: await vendorForItem(ctx, spec.sku),
      items: [{ reservationId: reservation.id, unitCost: spec.unitCost }],
    },
  );
  await service(ctx, PurchaseService).markAsSent(purchaseOrder.id);
  const ordered = await ctx.prisma.partsReservation.count({
    where: {
      tenant_id: ctx.tenantId,
      id: reservation.id,
      status: PartsReservationStatus.ORDERED,
      purchase_order_item_id: { not: null },
    },
  });
  if (ordered !== 1) throw new Error('Requisition reservation is not ORDERED');
  ctx.log(
    `requisition: sent purchase order ${purchaseOrder.order_number} with a reservation for workshop order ${order.order_number}`,
  );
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
