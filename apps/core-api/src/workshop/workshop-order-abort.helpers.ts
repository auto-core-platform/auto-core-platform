import { ConflictException } from '@nestjs/common';
import {
  LaborPauseReason,
  Prisma,
  WorkshopAbortCharge,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { dropDetachedDraftLines } from '../purchase/part-cancellation/part-cancellation.draft-lines.js';
import { completeNoticesForOrder } from '../vehicle/vehicle-notice-order-completion.js';
import type { AbortWorkshopOrderDto } from './dto/abort-workshop-order.dto.js';
import {
  appendWorkshopOrderCancelledDomainEvent,
  appendWorkshopOrderStatusChangedDomainEvent,
} from './workshop-domain-event.helpers.js';
import {
  findSentEstimateVersionIds,
  withdrawOpenEstimatesInTx,
} from './workshop-estimate-order-closed.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { releaseActiveOrderReservations } from './workshop-intake-retarget.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import { replaceLinesWithClockedTime } from './workshop-order-abort.time.js';
import {
  assertNoInvoiceOrOpenLoaner,
  hasStartedWork,
  loadActiveSiteOrderForCancel,
} from './workshop-order-cancel.helpers.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';

const ABORTABLE_ORDER_STATUSES: readonly WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

function refused(code: string, message: string): ConflictException {
  return new ConflictException({ code, message });
}

function notAbortable(message: string): ConflictException {
  return refused('WORKSHOP_ORDER_NOT_ABORTABLE', message);
}

async function assertAbortable(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  if (!(await hasStartedWork(tx, tenantId, orderId))) {
    throw notAbortable('Work has not started. Cancel the order instead.');
  }
  await assertNoInvoiceOrOpenLoaner(tx, tenantId, orderId);
  const issued = await tx.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: tenantId,
      part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
      workshop_task: { workshop_order_id: orderId },
    },
    select: { id: true },
  });
  // A partly issued line stays STAGED or PENDING_PICK; only its reservations tell.
  const partlyIssued = await tx.partsReservation.findFirst({
    where: {
      tenant_id: tenantId,
      quantity_consumed: { gt: 0 },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
    select: { id: true },
  });
  if (issued || partlyIssued) {
    throw refused(
      'WORKSHOP_ORDER_PARTS_ISSUED',
      'Undo the issued parts first, then stop the work.',
    );
  }
}

/** Ends every running time, so the mechanic can start elsewhere, and parks the unfinished tasks. */
async function stopWork(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  await tx.laborEntry.updateMany({
    where: {
      tenant_id: tenantId,
      ended_at: null,
      workshop_task: { workshop_order_id: orderId },
    },
    data: { ended_at: new Date(), pause_reason: LaborPauseReason.OTHER },
  });
  await tx.workshopTask.updateMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: {
        in: [
          WorkshopTaskStatus.IN_PROGRESS,
          WorkshopTaskStatus.WAITING_PARTS,
          WorkshopTaskStatus.WAITING_CUSTOMER,
        ],
      },
    },
    data: { status: WorkshopTaskStatus.PAUSED },
  });
}

async function releaseParts(
  tx: Prisma.TransactionClient,
  services: WorkshopIntakeServices,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    dto: AbortWorkshopOrderDto;
  },
): Promise<void> {
  const { tenantId, siteId, orderId, dto } = params;
  // Counted before the release resets the staged quantities.
  const stagedCount = await tx.partsReservation.count({
    where: {
      tenant_id: tenantId,
      quantity_staged: { gt: 0 },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
  });
  await releaseActiveOrderReservations({
    tx,
    tenantId,
    siteId,
    orderId,
    returnLocationId: dto.returnLocationId ?? null,
    returnLocationsByReservationId: new Map(
      (dto.returnLocations ?? []).map((entry) => [
        entry.reservationId,
        entry.locationId,
      ]),
    ),
    defaultLocations: services.defaultLocations,
    partsRequisitionService: services.partsRequisitionService,
  });
  await tx.workshopTaskLineItem.updateMany({
    where: {
      tenant_id: tenantId,
      part_execution_status: {
        in: [
          WorkshopPartLineExecutionStatus.REQUESTED,
          WorkshopPartLineExecutionStatus.PENDING_PICK,
          WorkshopPartLineExecutionStatus.STAGED,
        ],
      },
      workshop_task: { workshop_order_id: orderId },
    },
    data: { part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED },
  });
  await dropDetachedDraftLines(tx, tenantId, {
    workshop_task: { workshop_order_id: orderId },
  });
  // A filled box keeps its tote until the parts desk confirms it went back to stock (AUT-4079).
  if (stagedCount === 0) {
    await tx.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      data: { staging_location_id: null },
    });
  }
}

async function writeAbortEvent(
  tx: Prisma.TransactionClient,
  services: WorkshopIntakeServices,
  event: {
    tenantId: string;
    siteId: string;
    orderId: string;
    fromStatus: WorkshopOrderStatus;
    charge: WorkshopAbortCharge;
    round?: number;
  },
): Promise<void> {
  const { charge, round, ...input } = event;
  if (charge === WorkshopAbortCharge.NOTHING) {
    await appendWorkshopOrderCancelledDomainEvent(
      tx,
      services.domainEventStore,
      { ...input, round },
    );
    return;
  }
  await appendWorkshopOrderStatusChangedDomainEvent(
    tx,
    services.domainEventStore,
    { ...input, toStatus: WorkshopOrderStatus.COMPLETED },
  );
}

/**
 * AUT-3202 "Arbeit abbrechen": ends a started order with a reason. NOTHING cancels it; TIME completes it
 * with the clocked time as its only labor, ready to invoice. Time entries are kept.
 * Task rows are locked before the order row, as a mechanic start and a task completion do.
 */
export async function executeAbortWorkshopOrder(
  services: WorkshopIntakeServices,
  id: string,
  dto: AbortWorkshopOrderDto,
): Promise<WorkshopOrderWithRelations> {
  const { tenantId, persistedSiteId, existing } =
    await loadActiveSiteOrderForCancel(services, id);
  if (!ABORTABLE_ORDER_STATUSES.includes(existing.status)) {
    throw notAbortable('Only an open order can be stopped.');
  }
  if (existing.purpose === WorkshopOrderPurpose.STOCK_PREP) {
    throw notAbortable('A stock preparation order cannot be stopped.');
  }
  const sentEstimateVersionIds = await findSentEstimateVersionIds(
    services.prisma,
    tenantId,
    id,
  );
  const billsTime = dto.charge === WorkshopAbortCharge.TIME;

  return services.prisma.$transaction(async (tx) => {
    const tasks = await tx.workshopTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: id },
      select: { id: true },
    });
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_tasks',
      tenantId,
      ids: tasks.map((task) => task.id),
    });
    const updated = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: persistedSiteId,
        status: existing.status,
      },
      data: {
        status: billsTime
          ? WorkshopOrderStatus.COMPLETED
          : WorkshopOrderStatus.CANCELLED,
        aborted_at: new Date(),
        abort_reason: dto.reason,
        abort_charge: dto.charge,
        reschedule_notice_from_start_at: null,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        'Workshop order changed concurrently. Please refresh.',
      );
    }
    await assertAbortable(tx, tenantId, id);
    await stopWork(tx, tenantId, id);
    // Campaign work that was carried out is closed; the rest can be planned again.
    await completeNoticesForOrder(tx, tenantId, id);
    await withdrawOpenEstimatesInTx(tx, {
      tenantId,
      orderId: id,
      sentBefore: sentEstimateVersionIds,
      signatures: services.estimateSignatures,
    });
    await releaseParts(tx, services, {
      tenantId,
      siteId: persistedSiteId,
      orderId: id,
      dto,
    });
    if (billsTime) {
      const lines = await replaceLinesWithClockedTime(tx, {
        tenantId,
        orderId: id,
        hourlyRate: dto.hourlyRate!,
        label: dto.timeLineLabel!,
      });
      if (lines === 0) {
        throw refused(
          'WORKSHOP_ABORT_NO_TIME',
          'No time was clocked. Stop the work without billing.',
        );
      }
    }
    await tx.workshopTask.updateMany({
      where: { tenant_id: tenantId, workshop_order_id: id },
      data: { line_items_version: { increment: 1 } },
    });
    await writeAbortEvent(tx, services, {
      tenantId,
      siteId: persistedSiteId,
      orderId: id,
      fromStatus: existing.status,
      charge: dto.charge,
      round: existing.cancel_round,
    });
    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: persistedSiteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}
