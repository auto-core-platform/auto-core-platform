import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { replanNoticesForReopenedOrder } from '../vehicle/vehicle-notice-order-completion.js';
import type { ReopenWorkshopOrderConflictsDto } from './dto/reopen-cancelled-workshop-order.dto.js';
import {
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
  WORKSHOP_BAY_HELD_NO_DETAILS_CODE,
  WORKSHOP_BAY_OCCUPIED_CODE,
} from './workshop-booking-holds.js';
import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { appendWorkshopOrderStatusChangedDomainEvent } from './workshop-domain-event.helpers.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import { loadActiveSiteOrderForCancel } from './workshop-order-cancel.helpers.js';
import type {
  CancelSnapshot,
  CancelSnapshotLine,
} from './workshop-order-cancel-snapshot.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';

type Target = { tenantId: string; siteId: string; orderId: string };

const CLEARED = {
  cancelled_at: null,
  cancelled_by: null,
  cancel_reason: null,
  cancel_note: null,
  cancel_snapshot: Prisma.DbNull,
};

function unavailable(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_REOPEN_UNAVAILABLE',
    message: 'This cancellation cannot be taken back.',
  });
}

const BAY_TAKEN_CODES = new Set<string | undefined>([
  WORKSHOP_BAY_OCCUPIED_CODE,
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
  WORKSHOP_BAY_HELD_NO_DETAILS_CODE,
]);

/** Occupied, held by an online request, or deactivated meanwhile (the check answers "not found"). */
function isBayUnavailable(error: unknown): boolean {
  if (error instanceof NotFoundException) return true;
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse() as { code?: string };
  return BAY_TAKEN_CODES.has(body.code);
}

/** A bay that is unavailable meanwhile is named and dropped; the appointment time stays. */
async function recheckAppointment(
  services: WorkshopIntakeServices,
  tx: Prisma.TransactionClient,
  target: Target,
  order: WorkshopOrderWithRelations,
  bayName: string,
): Promise<
  Pick<ReopenWorkshopOrderConflictsDto, 'bayName' | 'appointmentPast'>
> {
  const { bay_id, scheduled_start_at } = order;
  const appointmentPast =
    order.status === WorkshopOrderStatus.SCHEDULED &&
    scheduled_start_at != null &&
    scheduled_start_at.getTime() < Date.now();
  // An order without a time window still holds its bay, so only a missing bay skips the check.
  if (!bay_id) {
    return { bayName: null, appointmentPast };
  }
  try {
    await services.scheduleService.assertBayFreeForOrder({
      tx,
      orderId: target.orderId,
      bayId: bay_id,
    });
    return { bayName: null, appointmentPast };
  } catch (error: unknown) {
    if (!isBayUnavailable(error)) throw error;
    await tx.workshopOrder.updateMany({
      where: {
        id: target.orderId,
        tenant_id: target.tenantId,
        site_id: target.siteId,
      },
      data: { bay_id: null },
    });
    return { bayName, appointmentPast };
  }
}

/** Puts a released line back as planned; returns the quantity that no longer fits into stock. */
async function restoreLine(
  services: WorkshopIntakeServices,
  tx: Prisma.TransactionClient,
  target: Target,
  line: CancelSnapshotLine,
): Promise<number> {
  const { tenantId, siteId } = target;
  const picked =
    line.partExecutionStatus === WorkshopPartLineExecutionStatus.STAGED ||
    line.partExecutionStatus === WorkshopPartLineExecutionStatus.CONSUMED;
  // The parts went back to their bin, so they have to be picked again.
  const { count } = await tx.workshopTaskLineItem.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: {
      quantity: line.quantity,
      part_execution_status: picked
        ? WorkshopPartLineExecutionStatus.PENDING_PICK
        : line.partExecutionStatus,
      line_discount_value: line.lineDiscountValue,
    },
  });
  const quantity = new Prisma.Decimal(line.reserved);
  if (count === 0 || !line.catalogItemId || quantity.lte(0)) return 0;
  const reserved = await services.positionPlan?.tryReservePartLine?.(
    tx,
    tenantId,
    siteId,
    { id: line.id, catalogItemId: line.catalogItemId, quantity },
  );
  return reserved ? 0 : quantity.toNumber();
}

async function restoreParts(
  services: WorkshopIntakeServices,
  tx: Prisma.TransactionClient,
  target: Target,
  lines: CancelSnapshotLine[],
): Promise<ReopenWorkshopOrderConflictsDto['parts']> {
  const missing: ReopenWorkshopOrderConflictsDto['parts'] = [];
  for (const line of lines) {
    const quantity = await restoreLine(services, tx, target, line);
    if (quantity > 0) {
      missing.push({ description: line.description, quantity });
    }
  }
  // Core charge and deposit lines follow their part back.
  for (const taskId of new Set(lines.map((line) => line.workshopTaskId))) {
    await syncLinkedCoreLines(tx, target.tenantId, taskId);
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: target.tenantId },
      data: { line_items_version: { increment: 1 } },
    });
  }
  return missing;
}

function auditActor() {
  const user = TenantContextStorage.getUser();
  return {
    actor_user_id: user?.userId ?? null,
    actor_role: user?.role ?? null,
    actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
  };
}

function auditRequest() {
  const meta = TenantContextStorage.getRequestMeta();
  return {
    request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
    source: meta?.source ?? null,
  };
}

/** Keeps who had cancelled, when and why after the order fields are cleared. */
async function auditReopen(
  tx: Prisma.TransactionClient,
  target: Target,
  before: Record<string, string | null>,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenant_id: target.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: target.orderId,
      action: AuditLogAction.UPDATE,
      ...auditActor(),
      ...auditRequest(),
      before,
      after: {
        cancelled_at: null,
        cancelled_by: null,
        cancel_reason: null,
        cancel_note: null,
      },
    },
  });
}

/**
 * AUT-4028 "Storno aufheben": the order returns to the status it was cancelled from. It locks the
 * tasks first, as billing and goods receipts do. The guarded status update comes next and holds the row lock. A taken
 * bay or missing stock does not block; both are reported.
 */
export async function executeReopenCancelledOrder(
  services: WorkshopIntakeServices,
  id: string,
): Promise<{
  order: WorkshopOrderWithRelations;
  conflicts: ReopenWorkshopOrderConflictsDto;
}> {
  const { tenantId, persistedSiteId, existing } =
    await loadActiveSiteOrderForCancel(services, id);
  const stored = await services.prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: persistedSiteId },
    select: {
      cancel_snapshot: true,
      cancelled_at: true,
      cancelled_by: true,
      cancel_reason: true,
      cancel_note: true,
    },
  });
  const snapshot = stored?.cancel_snapshot as CancelSnapshot | null | undefined;
  if (existing.status !== WorkshopOrderStatus.CANCELLED || !snapshot) {
    throw unavailable();
  }
  const target = { tenantId, siteId: persistedSiteId, orderId: id };
  const where = { id, tenant_id: tenantId, site_id: persistedSiteId };

  return services.prisma.$transaction(async (tx) => {
    await lockAllTasksOfOrder(tx, { tenantId, orderId: id });
    const updated = await tx.workshopOrder.updateMany({
      where: { ...where, status: WorkshopOrderStatus.CANCELLED },
      data: {
        ...CLEARED,
        status: snapshot.status,
        reschedule_notice_from_start_at: snapshot.rescheduleNoticeFrom,
        cancel_round: { increment: 1 },
      },
    });
    if (updated.count === 0) throw unavailable();
    const restored = await tx.workshopOrder.findFirstOrThrow({
      where,
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
    const appointment = await recheckAppointment(
      services,
      tx,
      target,
      restored,
      existing.bay?.name ?? '',
    );
    const parts = await restoreParts(services, tx, target, snapshot.lines);
    await replanNoticesForReopenedOrder(tx, tenantId, id, snapshot.noticeIds);
    await auditReopen(tx, target, {
      cancelled_at: stored!.cancelled_at?.toISOString() ?? null,
      cancelled_by: stored!.cancelled_by,
      cancel_reason: stored!.cancel_reason,
      cancel_note: stored!.cancel_note,
    });
    await appendWorkshopOrderStatusChangedDomainEvent(
      tx,
      services.domainEventStore,
      {
        ...target,
        fromStatus: WorkshopOrderStatus.CANCELLED,
        toStatus: snapshot.status,
      },
    );
    return {
      order: await tx.workshopOrder.findFirstOrThrow({
        where,
        include: ORDER_WITH_INVOICE_RELATIONS,
      }),
      conflicts: {
        ...appointment,
        parts,
        estimateWithdrawn: snapshot.withdrawnEstimates,
        customerNotified: snapshot.customerNotified,
      },
    };
  });
}
