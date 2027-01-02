import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  WorkshopCheckInStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import type {
  UndoWorkshopIntakeDto,
  WorkshopIntakeUndoStatusDto,
} from './dto/undo-workshop-intake.dto.js';
import {
  appendWorkshopOrderRescheduledIfMoved,
  appendWorkshopOrderStatusChangedDomainEvent,
} from './workshop-domain-event.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import type { IntakeSnapshot } from './workshop-intake-snapshot.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import {
  hasStartedWork,
  loadActiveSiteOrderForCancel,
} from './workshop-order-cancel.helpers.js';
import { dropPrintedRepairOrders } from './workshop-order-payer.helpers.js';
import { hasSignedRepairOrder } from './workshop-repair-order.gate.js';
import { lockReservationsForRelease } from '../purchase/purchase-lock.helpers.js';
import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { parseAppointmentSlot } from './workshop-schedule.service.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';

type Block = NonNullable<WorkshopIntakeUndoStatusDto['block']>;

const BLOCK_ERRORS: Record<Block, { code: string; message: string }> = {
  WORK_STARTED: {
    code: 'WORKSHOP_INTAKE_UNDO_WORK_STARTED',
    message: 'Work has started, so the intake cannot be taken back.',
  },
  SIGNED: {
    code: 'WORKSHOP_INTAKE_UNDO_SIGNED',
    message: 'Something was signed, so the intake cannot be taken back.',
  },
};

function unavailable(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_INTAKE_UNDO_UNAVAILABLE',
    message: 'This order has no accepted appointment to take back.',
  });
}

/** The signed check-in, anything signed since the intake, or an invoice. */
async function isSigned(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  since: Date,
): Promise<boolean> {
  const checkIn = await tx.workshopCheckIn.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopCheckInStatus.COMPLETED,
    },
    select: { id: true },
  });
  if (checkIn) return true;
  if (await hasSignedRepairOrder(tx, { tenantId, orderId })) return true;
  const signature = await tx.signatureRequest.findFirst({
    where: {
      tenant_id: tenantId,
      signed_at: { gte: since },
      OR: [
        { workshop_order_id: orderId },
        {
          workshop_estimate_version: {
            estimate: { workshop_order_id: orderId },
          },
        },
      ],
    },
    select: { id: true },
  });
  if (signature) return true;
  const invoice = await tx.invoice.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  return Boolean(invoice);
}

async function findBlock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: { id: string; status: WorkshopOrderStatus },
  snapshot: IntakeSnapshot,
): Promise<Block | null> {
  if (
    order.status !== WorkshopOrderStatus.INTAKE ||
    (await hasStartedWork(tx, tenantId, order.id))
  ) {
    return 'WORK_STARTED';
  }
  return (await isSigned(tx, tenantId, order.id, new Date(snapshot.takenAt)))
    ? 'SIGNED'
    : null;
}

async function loadAcceptedOrder(services: WorkshopIntakeServices, id: string) {
  const { tenantId, persistedSiteId } = await loadActiveSiteOrderForCancel(
    services,
    id,
  );
  const order = await services.prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: persistedSiteId },
    select: {
      id: true,
      status: true,
      vehicle_id: true,
      odometer: true,
      bay_id: true,
      bill_to_customer_id: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
      intake_snapshot: true,
    },
  });
  if (!order) throw new NotFoundException(`Workshop order ${id} not found`);
  const open =
    order.status === WorkshopOrderStatus.INTAKE ||
    order.status === WorkshopOrderStatus.IN_PROGRESS;
  const snapshot = open
    ? (order.intake_snapshot as IntakeSnapshot | null)
    : null;
  return { tenantId, siteId: persistedSiteId, order, snapshot };
}

export async function executeGetIntakeUndoStatus(
  services: WorkshopIntakeServices,
  id: string,
): Promise<WorkshopIntakeUndoStatusDto> {
  const { tenantId, order, snapshot } = await loadAcceptedOrder(services, id);
  if (!snapshot) return { available: false, block: null };
  const block = await findBlock(services.prisma, tenantId, order, snapshot);
  return { available: true, block };
}

/** A new time picked because the old one is taken; the customer still has to hear about it. */
function slotOverride(dto: UndoWorkshopIntakeDto, snapshot: IntakeSnapshot) {
  if (!dto.slot) return {};
  const previous = snapshot.order.scheduled_start_at;
  const { start, end } = parseAppointmentSlot(dto.slot.startAt, dto.slot.endAt);
  return {
    bay_id: dto.slot.bayId,
    scheduled_start_at: start,
    scheduled_end_at: end,
    bring_at: null,
    bring_at_manual: false,
    reschedule_notice_from_start_at:
      snapshot.order.reschedule_notice_from_start_at ?? previous,
  };
}

/**
 * Parts that intake reserved go back to waiting for the car. Picked or ordered parts stay: the appointment
 * still needs them. Releasing zeroes and cancels a line, so each released line gets its planned values back.
 */
async function releaseIntakeReservations(
  services: WorkshopIntakeServices,
  tx: Prisma.TransactionClient,
  tenantId: string,
  snapshot: IntakeSnapshot,
): Promise<void> {
  if (snapshot.deferredLines.length === 0) return;
  const reservations = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      status: PartsReservationStatus.OPEN,
      quantity_staged: { equals: 0 },
      workshop_task_line_item_id: {
        in: snapshot.deferredLines.map((line) => line.id),
      },
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      workshop_task_line_item: { select: { workshop_task_id: true } },
    },
  });
  await lockReservationsForRelease(tx, tenantId, reservations);
  for (const reservation of reservations) {
    await services.partsRequisitionService.releaseReservation(
      reservation.id,
      {},
      tx,
    );
  }
  const releasedIds = new Set(
    reservations.map((row) => row.workshop_task_line_item_id),
  );
  const released = snapshot.deferredLines.filter((line) =>
    releasedIds.has(line.id),
  );
  for (const line of released) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        quantity: line.quantity,
        part_execution_status: line.part_execution_status,
        line_discount_value: line.line_discount_value,
        deferred_part_reservation: true,
      },
    });
  }
  // Core charge and deposit lines follow their part back.
  for (const taskId of new Set(released.map((line) => line.workshop_task_id))) {
    await syncLinkedCoreLines(tx, tenantId, taskId);
  }
}

/**
 * AUT-4041: the draft follows the restored key tag. Otherwise it keeps the taken-back one, and a draft save counts it as
 * unchanged. Snapshots from before the key tag existed leave both alone.
 */
async function restoreDraftKeyTag(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  snapshot: IntakeSnapshot,
): Promise<void> {
  const { key_tag: keyTag } = snapshot.order;
  if (keyTag === undefined) return;
  await tx.workshopCheckIn.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopCheckInStatus.DRAFT,
    },
    data: { key_tag: keyTag ?? '', revision: { increment: 1 } },
  });
}

/** The reading typed at intake belongs to the wrong car; later readings are left alone. */
async function restoreVehicleMileage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: { vehicle_id: string; odometer: number | null },
  snapshot: IntakeSnapshot,
): Promise<void> {
  if (order.odometer == null) return;
  await tx.vehicle.updateMany({
    where: {
      id: order.vehicle_id,
      tenant_id: tenantId,
      mileage: order.odometer,
    },
    data: { mileage: snapshot.vehicleMileage },
  });
}

/** AUT-4906: clears the adviser the intake filled in; a person chosen later stays. */
async function clearFilledAdvisor(
  tx: Prisma.TransactionClient,
  target: { tenantId: string; siteId: string; orderId: string },
  { filledServiceAdvisorId }: IntakeSnapshot,
): Promise<void> {
  if (!filledServiceAdvisorId) return;
  await tx.workshopOrder.updateMany({
    where: {
      id: target.orderId,
      tenant_id: target.tenantId,
      site_id: target.siteId,
      service_advisor_id: filledServiceAdvisorId,
    },
    data: { service_advisor_id: null },
  });
}

/**
 * AUT-3915: puts an accepted appointment back to SCHEDULED with its time, bay, mechanic and texts. It locks
 * the tasks first, as billing and goods receipts do. The status update comes next and holds the row lock, so a
 * mechanic start that races it cannot slip through. A taken bay
 * rolls everything back with `WORKSHOP_BAY_OCCUPIED`.
 */
export async function executeUndoIntake(
  services: WorkshopIntakeServices,
  id: string,
  dto: UndoWorkshopIntakeDto,
): Promise<WorkshopOrderWithRelations> {
  const { tenantId, siteId, order, snapshot } = await loadAcceptedOrder(
    services,
    id,
  );
  if (!snapshot) throw unavailable();
  if (order.status !== WorkshopOrderStatus.INTAKE) {
    throw new ConflictException(BLOCK_ERRORS.WORK_STARTED);
  }
  const restored = { ...snapshot.order, ...slotOverride(dto, snapshot) };

  return services.prisma.$transaction(async (tx) => {
    await lockAllTasksOfOrder(tx, { tenantId, orderId: id });
    const updated = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        status: WorkshopOrderStatus.INTAKE,
      },
      data: {
        ...restored,
        status: WorkshopOrderStatus.SCHEDULED,
        intake_snapshot: Prisma.DbNull,
      },
    });
    if (updated.count === 0) throw unavailable();
    // A sheet printed since the intake names the payer that is now taken back (AUT-4909).
    // Older snapshots hold no payer; then the order keeps its own.
    if (
      restored.bill_to_customer_id !== undefined &&
      restored.bill_to_customer_id !== order.bill_to_customer_id
    ) {
      await dropPrintedRepairOrders(tx, tenantId, id);
    }
    const block = await findBlock(tx, tenantId, order, snapshot);
    if (block) throw new ConflictException(BLOCK_ERRORS[block]);
    await clearFilledAdvisor(tx, { tenantId, siteId, orderId: id }, snapshot);

    const result = await tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
    const { bay_id, scheduled_start_at, scheduled_end_at } = result;
    if (bay_id && scheduled_start_at && scheduled_end_at) {
      await services.scheduleService.assertBayFreeForOrder({
        tx,
        orderId: id,
        bayId: bay_id,
      });
    }
    await releaseIntakeReservations(services, tx, tenantId, snapshot);
    await restoreVehicleMileage(tx, tenantId, order, snapshot);
    await restoreDraftKeyTag(tx, tenantId, id, snapshot);
    await appendWorkshopOrderStatusChangedDomainEvent(
      tx,
      services.domainEventStore,
      {
        tenantId,
        siteId,
        orderId: id,
        fromStatus: WorkshopOrderStatus.INTAKE,
        toStatus: WorkshopOrderStatus.SCHEDULED,
      },
    );
    await appendWorkshopOrderRescheduledIfMoved(tx, services.domainEventStore, {
      tenantId,
      siteId,
      orderId: id,
      previous: {
        bayId: order.bay_id,
        startAt: order.scheduled_start_at,
        endAt: order.scheduled_end_at,
      },
      current: {
        bayId: bay_id,
        startAt: scheduled_start_at,
        endAt: scheduled_end_at,
      },
    });
    return result;
  });
}
