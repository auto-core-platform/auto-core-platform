import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  appendWorkshopOrderStatusChangedDomainEvent,
  appendWorkshopOrderStatusChangedIfSited,
} from '../workshop/workshop-domain-event.helpers.js';
import { ConflictException } from '@nestjs/common';
import {
  completeNoticesForOrder,
  plannedNoticeIds,
} from '../vehicle/vehicle-notice-order-completion.js';
import {
  LaborPauseReason,
  type Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import { assertEstimateApprovedOrAcknowledged } from '../workshop/workshop-estimate-approval-gate.js';
import { assertTaskPartsComplete } from '../parts-requisition/task-parts-conflict.js';
import { lockOrderForTaskCompletion } from '../workshop/workshop-order-completion-lock.js';
import { assertPickerlChecklistComplete } from '../workshop/workshop-inspection-completion.gate.js';
import { lockWorkshopRows } from '../workshop/workshop-task.helpers.js';
import { assertCarNotWithCustomer } from '../workshop/workshop-car-away.guard.js';
import { assertOrderTakesWork } from './mechanic-task-access.js';
import { assertRepairOrderAllowsWorkStart } from '../workshop/workshop-repair-order.gate.js';

export const MECHANIC_TASK_PARTS_OPEN = 'MECHANIC_TASK_PARTS_OPEN';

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
    case LaborPauseReason.ATTENDANCE_PUNCH:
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
}

/**
 * Atomically closes an active labor entry and transitions the task status.
 * Returns whether the task status actually changed (false when the office moved the task off IN_PROGRESS first).
 */
export async function closeLaborEntryAndTransitionTask(
  tx: Prisma.TransactionClient,
  params: CloseLaborAndTransitionParams,
): Promise<boolean> {
  const { tenantId, openEntryId, taskId, pauseReason, nextTaskStatus } = params;
  const pauseNote = params.pauseNote ?? null;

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

  if (nextTaskStatus === null) {
    return false;
  }
  // AUT-3185: a task the office already moved off IN_PROGRESS keeps its status; the entry above is closed either way.
  const moved = await tx.workshopTask.updateMany({
    where: {
      id: taskId,
      tenant_id: tenantId,
      status: WorkshopTaskStatus.IN_PROGRESS,
    },
    data: { status: nextTaskStatus },
  });
  return moved.count > 0;
}

/**
 * AUT-3185: ends the open labor entry of a task whose status is no longer IN_PROGRESS (a stuck time),
 * in the caller's transaction. Returns whether an entry was closed.
 */
export async function closeStuckLaborEntry(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; openEntryId: string },
): Promise<boolean> {
  const closed = await tx.laborEntry.updateMany({
    where: {
      id: params.openEntryId,
      tenant_id: params.tenantId,
      ended_at: null,
    },
    data: {
      ended_at: new Date(),
      pause_reason: LaborPauseReason.OTHER,
    },
  });
  return closed.count > 0;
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
): Promise<string> {
  const { tenantId, taskId, mechanicId, taskWasAlreadyInProgress } = params;
  const label = params.taskLabel ?? `Task ${taskId}`;

  // AUT-3189: the entry comes first, so a parallel start hits the one-open-entry index before the status guard
  // and gets the running-time answer. A rejected guard rolls the entry back.
  const entry = await tx.laborEntry.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      employee_id: mechanicId,
      started_at: new Date(),
    },
  });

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
  return entry.id;
}

/**
 * Holds the order row for a time entry about to start, so a departure running in parallel either waits and sees the
 * entry, or wins and the start is refused. Task rows are locked first, as in task completion.
 */
export async function lockOrderForWorkStart(
  tx: Prisma.TransactionClient,
  ref: {
    tenantId: string;
    siteId: string | null;
    orderId: string;
    taskIds: string[];
  },
): Promise<void> {
  const { tenantId, orderId, taskIds } = ref;
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    ids: taskIds,
  });
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_orders',
    tenantId,
    ids: [orderId],
  });
  // site-scope-exempt: status probe of the order whose task the caller already resolved in this transaction
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: { status: true },
  });
  assertOrderTakesWork(order?.status);
  await assertCarNotWithCustomer(tx, ref);
  await assertRepairOrderAllowsWorkStart(tx, { tenantId, orderId });
}

/** A cancelled or stopped order takes no work: a start, switch or completion rolls back. */
async function assertOrderNotCancelled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  // site-scope-exempt: status probe of the order whose task the caller already resolved in this transaction
  const latest = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: { status: true, aborted_at: true },
  });
  if (latest?.status === WorkshopOrderStatus.CANCELLED) {
    throw new ConflictException('Workshop order is cancelled.');
  }
  // AUT-3202: a stopped order that waits for its invoice takes no work either.
  if (latest?.status === WorkshopOrderStatus.COMPLETED && latest.aborted_at) {
    throw new ConflictException('Work on this order was stopped.');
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
    data: {
      status: WorkshopOrderStatus.IN_PROGRESS,
      reschedule_notice_from_start_at: null,
    },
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
}

/**
 * AUT-2405: the last task completes the order, which needs an approved estimate.
 * A mechanic cannot override: without approval (or an earlier advisor reason) the
 * completion stops with WORKSHOP_ESTIMATE_NOT_APPROVED and the order stays open.
 */
async function assertEstimateGateForLastTask(
  tx: Prisma.TransactionClient,
  params: CompleteLaborAndTaskParams,
  allOtherTasksDone: boolean,
): Promise<void> {
  if (!allOtherTasksDone) {
    return;
  }
  await assertEstimateApprovedOrAcknowledged(tx, {
    tenantId: params.tenantId,
    orderId: params.orderId,
  });
}

/** AUT-3188: read under the order completion lock, so a parallel completion cannot be missed. */
async function lockAndCheckAllOtherTasksDone(
  tx: Prisma.TransactionClient,
  { tenantId, orderId, taskId }: CompleteLaborAndTaskParams,
): Promise<boolean> {
  await lockOrderForTaskCompletion(tx, tenantId, orderId);
  const openOthers = await tx.workshopTask.count({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      id: { not: taskId },
      status: { not: WorkshopTaskStatus.DONE },
    },
  });
  return openOthers === 0;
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
): Promise<{ completedOrder: boolean; plannedNoticeIds: string[] }> {
  const { tenantId, taskId, orderId, openEntryId } = params;

  // Completion shares the task-first lock order with reservation mutations.
  // eslint-disable-next-line no-restricted-syntax -- task gate requires a row lock.
  const locked = await tx.$queryRaw<{ status: WorkshopTaskStatus }[]>`
    SELECT status
    FROM workshop_tasks
    WHERE tenant_id = ${tenantId} AND id = ${taskId}
    FOR UPDATE
  `;
  // AUT-3202: read after the task lock, which stopping work also takes.
  await assertOrderNotCancelled(tx, tenantId, orderId);
  await assertTaskPartsComplete(
    tx,
    tenantId,
    taskId,
    MECHANIC_TASK_PARTS_OPEN,
    'Task cannot be completed while part lines are still open.',
  );
  await assertPickerlChecklistComplete(tx, tenantId, taskId);
  const allOtherTasksDone = await lockAndCheckAllOtherTasksDone(tx, params);
  // AUT-4909: completing a task that was never started starts work as well.
  if (locked?.[0]?.status === WorkshopTaskStatus.NOT_STARTED) {
    await assertRepairOrderAllowsWorkStart(tx, { tenantId, orderId });
  }
  await assertEstimateGateForLastTask(tx, params, allOtherTasksDone);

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

  let completedOrder = false;
  let noticeIds: string[] = [];
  if (allOtherTasksDone) {
    const completed = await tx.workshopOrder.updateMany({
      where: {
        id: orderId,
        tenant_id: tenantId,
        status: WorkshopOrderStatus.IN_PROGRESS,
        car_with_customer_since: null,
      },
      data: { status: WorkshopOrderStatus.COMPLETED },
    });
    if (completed.count === 0) {
      // AUT-4621: with the car away the whole task completion is refused.
      await assertCarNotWithCustomer(tx, {
        tenantId,
        siteId: params.siteId,
        orderId,
      });
    }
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
      completedOrder = true;
      noticeIds = await plannedNoticeIds(tx, tenantId, orderId);
      await completeNoticesForOrder(tx, tenantId, orderId);
    }
  }
  return { completedOrder, plannedNoticeIds: noticeIds };
}
