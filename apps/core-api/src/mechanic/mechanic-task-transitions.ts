import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  appendWorkshopOrderStatusChangedDomainEvent,
  appendWorkshopOrderStatusChangedIfSited,
} from '../workshop/workshop-domain-event.helpers.js';
import { ConflictException } from '@nestjs/common';
import { completeNoticesForOrder } from '../vehicle/vehicle-notice-order-completion.js';
import {
  LaborPauseReason,
  type Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import {
  isTaskBlockedByParts,
  listBlockingPartLineIds,
  type TaskPartsGateState,
} from '../parts-requisition/parts-requisition.helpers.js';

export const MECHANIC_TASK_PARTS_OPEN = 'MECHANIC_TASK_PARTS_OPEN';

/** 409 naming the open part lines (`Oil Filter ×2, ...`) so the mechanic knows whom to call. */
export function mechanicTaskPartsOpenConflict(
  parts: ReadonlyArray<{ description: string; quantity: unknown }>,
): ConflictException {
  return new ConflictException({
    code: MECHANIC_TASK_PARTS_OPEN,
    message: 'Task cannot be completed while part lines are still open.',
    parts: parts
      .map((part) => `${part.description} ×${Number(part.quantity)}`)
      .join(', '),
  });
}

/**
 * Maps a `LaborPauseReason` to the resulting `WorkshopTaskStatus` for that
 * task after the labor entry is closed. Returns `null` when the status
 * should remain unchanged. `OTHER` pauses the task (AUT-1501), so it
 * no longer shows as "in progress" while nobody works on it.
 *
 * ADR-0014 §4.3 pause-reason mapping table.
 */
export function pauseReasonToTaskStatus(
  reason: LaborPauseReason,
): WorkshopTaskStatus | null {
  switch (reason) {
    case LaborPauseReason.WAITING_PARTS:
      return WorkshopTaskStatus.WAITING_PARTS;
    case LaborPauseReason.WAITING_CUSTOMER:
      return WorkshopTaskStatus.WAITING_CUSTOMER;
    case LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY:
      return WorkshopTaskStatus.PAUSED;
    case LaborPauseReason.OTHER:
      return WorkshopTaskStatus.PAUSED;
    case LaborPauseReason.AUTO_SHIFT_CLOSE:
      return null; // scheduler-only: no task status change
  }
}

export interface CloseLaborAndTransitionParams {
  tenantId: string;
  openEntryId: string;
  taskId: string;
  pauseReason: LaborPauseReason;
  pauseNote?: string | null;
  nextTaskStatus: WorkshopTaskStatus | null;
  taskLabel?: string;
}

/**
 * Atomically closes an active labor entry and transitions the task status
 * with concurrency protection.
 */
export async function closeLaborEntryAndTransitionTask(
  tx: Prisma.TransactionClient,
  params: CloseLaborAndTransitionParams,
): Promise<void> {
  const { tenantId, openEntryId, taskId, pauseReason, nextTaskStatus } = params;
  const pauseNote = params.pauseNote ?? null;
  const label = params.taskLabel ?? `Task ${taskId}`;

  const laborEntryUpdate = await tx.laborEntry.updateMany({
    where: {
      id: openEntryId,
      tenant_id: tenantId,
      ended_at: null,
    },
    data: {
      ended_at: new Date(),
      pause_reason: pauseReason,
      ...(pauseNote !== null ? { pause_note: pauseNote } : {}),
    },
  });

  if (laborEntryUpdate.count === 0) {
    throw new ConflictException(
      `Open labor entry ${openEntryId} changed concurrently. Please refresh and try again.`,
    );
  }

  if (nextTaskStatus !== null) {
    const taskUpdate = await tx.workshopTask.updateMany({
      where: {
        id: taskId,
        tenant_id: tenantId,
        status: WorkshopTaskStatus.IN_PROGRESS,
      },
      data: { status: nextTaskStatus },
    });

    if (taskUpdate.count === 0) {
      throw new ConflictException(
        `${label} status changed concurrently. Please refresh and try again.`,
      );
    }
  }
}

export interface StartLaborAndTransitionParams {
  tenantId: string;
  taskId: string;
  mechanicId: string;
  taskWasAlreadyInProgress: boolean;
  taskLabel?: string;
}

/**
 * Atomically guards task transition to IN_PROGRESS and creates a new LaborEntry.
 */
export async function startLaborAndTransitionTask(
  tx: Prisma.TransactionClient,
  params: StartLaborAndTransitionParams,
): Promise<void> {
  const { tenantId, taskId, mechanicId, taskWasAlreadyInProgress } = params;
  const label = params.taskLabel ?? `Task ${taskId}`;

  if (!taskWasAlreadyInProgress) {
    const taskUpdate = await tx.workshopTask.updateMany({
      where: {
        id: taskId,
        tenant_id: tenantId,
        status: {
          notIn: [WorkshopTaskStatus.IN_PROGRESS, WorkshopTaskStatus.DONE],
        },
      },
      data: { status: WorkshopTaskStatus.IN_PROGRESS },
    });

    if (taskUpdate.count === 0) {
      throw new ConflictException(
        `${label} status changed concurrently. Please refresh and try again.`,
      );
    }
  }

  await tx.laborEntry.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      employee_id: mechanicId,
      started_at: new Date(),
    },
  });
}

/** A cancelled order takes no work: the start or switch rolls back with its labor entry. */
async function assertOrderNotCancelled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  // site-scope-exempt: status probe of the order whose task the caller already resolved in this transaction
  const latest = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: { status: true },
  });
  if (latest?.status === WorkshopOrderStatus.CANCELLED) {
    throw new ConflictException('Workshop order is cancelled.');
  }
}

/**
 * Ensures the parent order is IN_PROGRESS when task work begins.
 */
export async function ensureOrderInProgress(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const notStarted = {
    NOT: {
      status: {
        in: [
          WorkshopOrderStatus.IN_PROGRESS,
          WorkshopOrderStatus.COMPLETED,
          WorkshopOrderStatus.INVOICED,
          WorkshopOrderStatus.CANCELLED,
        ],
      },
    },
  };
  // Only the event needs a site (domain_events.site_id is required); the status moves for every order.
  const sited = await tx.workshopOrder.findFirst({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: { not: null },
      ...notStarted,
    },
    select: { status: true, site_id: true },
  });
  const moved = await tx.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: tenantId, ...notStarted },
    data: { status: WorkshopOrderStatus.IN_PROGRESS },
  });
  if (moved.count === 0) {
    await assertOrderNotCancelled(tx, tenantId, orderId);
  }
  if (moved.count > 0 && sited?.site_id) {
    await appendWorkshopOrderStatusChangedDomainEvent(tx, domainEventStore, {
      tenantId,
      siteId: sited.site_id,
      orderId,
      fromStatus: sited.status,
      toStatus: WorkshopOrderStatus.IN_PROGRESS,
    });
  }
}

export interface CompleteLaborAndTaskParams {
  tenantId: string;
  siteId: string;
  taskId: string;
  orderId: string;
  openEntryId: string | null;
  allOtherTasksDone: boolean;
  onOrderCompleted?: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) => Promise<void>;
}

/**
 * Atomically completes active labor, marks task DONE, and transitions
 * order to COMPLETED if all other tasks are complete.
 */
export async function completeLaborAndTask(
  tx: Prisma.TransactionClient,
  vehicleLedger: VehicleLedgerService,
  domainEventStore: DomainEventStoreService,
  params: CompleteLaborAndTaskParams,
): Promise<void> {
  const { tenantId, taskId, orderId, openEntryId, allOtherTasksDone } = params;

  // Completion shares the task-first lock order with reservation mutations.
  // eslint-disable-next-line no-restricted-syntax -- task gate requires a row lock.
  await tx.$queryRaw`
    SELECT id
    FROM workshop_tasks
    WHERE tenant_id = ${tenantId} AND id = ${taskId}
    FOR UPDATE
  `;
  const lines =
    (await tx.workshopTaskLineItem.findMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      select: {
        id: true,
        description: true,
        quantity: true,
        part_execution_status: true,
        catalog_item_id: true,
      },
    })) ?? [];
  const reservations =
    (await tx.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: { workshop_task_id: taskId },
      },
      select: {
        workshop_task_line_item_id: true,
        status: true,
        quantity: true,
        quantity_consumed: true,
        quantity_returned: true,
        quantity_staged: true,
      },
    })) ?? [];
  if (
    isTaskBlockedByParts({
      lines,
      reservations,
    } satisfies TaskPartsGateState)
  ) {
    const blockingIds = listBlockingPartLineIds(lines, reservations);
    throw mechanicTaskPartsOpenConflict(
      lines.filter((line) => blockingIds.has(line.id)),
    );
  }

  if (openEntryId) {
    const laborEntryUpdate = await tx.laborEntry.updateMany({
      where: {
        id: openEntryId,
        tenant_id: tenantId,
        ended_at: null,
      },
      data: { ended_at: new Date() },
    });

    if (laborEntryUpdate.count === 0) {
      throw new ConflictException(
        `Open labor entry ${openEntryId} changed concurrently. Please refresh and try again.`,
      );
    }
  }

  const taskUpdate = await tx.workshopTask.updateMany({
    where: {
      id: taskId,
      tenant_id: tenantId,
      status: { not: WorkshopTaskStatus.DONE },
    },
    data: { status: WorkshopTaskStatus.DONE },
  });

  if (taskUpdate.count === 0) {
    throw new ConflictException(
      `Task ${taskId} status changed concurrently. Please refresh and try again.`,
    );
  }

  if (allOtherTasksDone) {
    const completed = await tx.workshopOrder.updateMany({
      where: {
        id: orderId,
        tenant_id: tenantId,
        status: WorkshopOrderStatus.IN_PROGRESS,
      },
      data: { status: WorkshopOrderStatus.COMPLETED },
    });
    if (completed.count > 0) {
      await appendWorkshopOrderStatusChangedIfSited(tx, domainEventStore, {
        tenantId,
        siteId: params.siteId,
        orderId,
        fromStatus: WorkshopOrderStatus.IN_PROGRESS,
        toStatus: WorkshopOrderStatus.COMPLETED,
      });
      await vehicleLedger.completeStockPrep(
        tx,
        tenantId,
        orderId,
        params.siteId,
      );
      if (params.onOrderCompleted) {
        await params.onOrderCompleted(tx, tenantId, params.siteId, orderId);
      }
      await completeNoticesForOrder(tx, tenantId, orderId);
    }
  }
}
