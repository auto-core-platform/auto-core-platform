import { ConflictException } from '@nestjs/common';
import {
  NotificationEventType,
  NotificationOutboxStatus,
  type Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { invoicesOfCurrentRound } from '../invoices/invoice-billing-rounds.helpers.js';
import { reopenNoticesAfterCompletionUndo } from '../vehicle/vehicle-notice-order-completion.js';
import { appendWorkshopOrderStatusChangedIfSited } from '../workshop/workshop-domain-event.helpers.js';
import { lockOrderForTaskCompletion } from '../workshop/workshop-order-completion-lock.js';
import {
  READY_PHONE_AUDIT_ENTITY,
  READY_PHONE_AUDIT_SOURCE,
} from '../workshop/workshop-order-ready.constants.js';
import { lockWorkshopRows } from '../workshop/workshop-task.helpers.js';
import { ensureMechanicClockedIn } from './mechanic-attendance.js';
import {
  findLastMechanicAction,
  logMechanicUndo,
  type MechanicActionRecord,
  type MechanicCompleteRecord,
  type MechanicStartRecord,
} from './mechanic-task-action-log.js';
import {
  LABOR_ENTRY_ALREADY_OPEN,
  MECHANIC_UNDO_EXPIRED,
  MECHANIC_UNDO_LOCKED,
  MECHANIC_UNDO_NOT_POSSIBLE,
} from './mechanic-error-codes.js';

/** The toast offers 10 s; the extra time covers a paused toast and a slow connection. Later changes are for the office. */
export const UNDO_WINDOW_MS = 30_000;

export type UndoAction = MechanicActionRecord['action'];

export interface UndoTaskActionParams {
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
  mechanicId: string;
  action: UndoAction;
}

type OrderState = {
  status: WorkshopOrderStatus;
  vehicle_handed_over_at: Date | null;
  car_with_customer_since: Date | null;
};

function refuse(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

const notPossible = (): never =>
  refuse(MECHANIC_UNDO_NOT_POSSIBLE, 'This action can no longer be undone.');

const locked = (): never =>
  refuse(
    MECHANIC_UNDO_LOCKED,
    'Invoiced, booked or the customer was informed: ask the office.',
  );

function expectOne({ count }: { count: number }): void {
  if (count !== 1) notPossible();
}

async function hasCurrentInvoice(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: UndoTaskActionParams,
): Promise<boolean> {
  const invoices = await tx.invoice.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      billing_round: true,
      fully_credited_at: true,
      workshop_order: { select: { billing_round: true } },
    },
  });
  return (
    invoicesOfCurrentRound({
      billing_round: invoices[0]?.workshop_order?.billing_round,
      invoices,
    }).length > 0
  );
}

/** A ready email or a recorded phone call since the action. */
async function wasCustomerInformed(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: UndoTaskActionParams,
  since: Date,
): Promise<boolean> {
  const email = await tx.notificationOutbox.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      event_type: NotificationEventType.WORKSHOP_ORDER_READY,
      status: { not: NotificationOutboxStatus.SUPPRESSED },
      createdAt: { gte: since },
    },
    select: { id: true },
  });
  if (email) return true;
  const phone = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: READY_PHONE_AUDIT_ENTITY,
      entity_id: orderId,
      source: READY_PHONE_AUDIT_SOURCE,
      occurred_at: { gte: since },
    },
    select: { id: true },
  });
  return phone !== null;
}

/** AUT-3209: after an invoice, a handover, a customer notice or a cost booking only the office may change it. */
async function assertNotLocked(
  tx: Prisma.TransactionClient,
  params: UndoTaskActionParams,
  order: OrderState,
  record: MechanicActionRecord,
  since: Date,
): Promise<void> {
  if (
    order.status === WorkshopOrderStatus.INVOICED ||
    order.vehicle_handed_over_at ||
    (await hasCurrentInvoice(tx, params)) ||
    (await wasCustomerInformed(tx, params, since))
  ) {
    locked();
  }
  if (record.action !== 'COMPLETE' || !record.completedOrder) return;
  // A stock preparation order books its cost on completion; that booking stays.
  const booked = await tx.vehicleLedgerEntry.findFirst({
    where: { tenant_id: params.tenantId, workshop_order_id: params.orderId },
    select: { id: true },
  });
  if (booked) locked();
}

async function moveTask(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  from: WorkshopTaskStatus,
  to: WorkshopTaskStatus,
): Promise<void> {
  expectOne(
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId, status: from },
      data: { status: to },
    }),
  );
}

async function moveOrder(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: UndoTaskActionParams,
  from: WorkshopOrderStatus,
  to: WorkshopOrderStatus,
  extraData: Prisma.WorkshopOrderUpdateManyMutationInput = {},
): Promise<void> {
  const { tenantId, siteId, orderId } = params;
  expectOne(
    await tx.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId, status: from },
      data: { status: to, ...extraData },
    }),
  );
  await appendWorkshopOrderStatusChangedIfSited(tx, domainEventStore, {
    tenantId,
    siteId,
    orderId,
    fromStatus: from,
    toStatus: to,
  });
}

/** Opens the time a switch ended again, and puts its task back. */
async function resumePreviousTime(
  tx: Prisma.TransactionClient,
  tenantId: string,
  previous: NonNullable<MechanicStartRecord['previous']>,
): Promise<void> {
  // The other order may have been closed, or its car fetched, since the switch.
  const workable = await tx.workshopTask.count({
    where: {
      id: previous.taskId,
      tenant_id: tenantId,
      workshop_order: {
        status: {
          notIn: [WorkshopOrderStatus.CANCELLED, WorkshopOrderStatus.INVOICED],
        },
        car_with_customer_since: null,
        // AUT-3202: no time runs on stopped work.
        aborted_at: null,
      },
    },
  });
  if (workable !== 1) notPossible();
  expectOne(
    await tx.laborEntry.updateMany({
      where: {
        id: previous.entryId,
        tenant_id: tenantId,
        ended_at: { not: null },
      },
      data: { ended_at: null, pause_reason: null, pause_note: null },
    }),
  );
  await moveTask(
    tx,
    tenantId,
    previous.taskId,
    previous.statusAfter,
    previous.statusBefore,
  );
}

/** The order goes back only while nobody else works on it. */
async function restoreOrderAfterStart(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: UndoTaskActionParams,
  record: MechanicStartRecord,
): Promise<void> {
  if (!record.orderStatusBefore) return;
  const { tenantId, orderId } = params;
  const stillWorked = await tx.workshopTask.count({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      OR: [
        { status: WorkshopTaskStatus.IN_PROGRESS },
        { labor_entries: { some: { ended_at: null } } },
      ],
    },
  });
  if (stillWorked > 0) return;
  await moveOrder(
    tx,
    domainEventStore,
    params,
    WorkshopOrderStatus.IN_PROGRESS,
    record.orderStatusBefore,
    { reschedule_notice_from_start_at: record.rescheduleNoticeFrom },
  );
}

async function undoStart(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: UndoTaskActionParams,
  record: MechanicStartRecord,
): Promise<void> {
  const { tenantId, taskId } = params;
  // The time of the wrong start is discarded, but only while it still runs.
  expectOne(
    await tx.laborEntry.deleteMany({
      where: {
        id: record.startedEntryId,
        tenant_id: tenantId,
        ended_at: null,
      },
    }),
  );
  await moveTask(
    tx,
    tenantId,
    taskId,
    WorkshopTaskStatus.IN_PROGRESS,
    record.taskStatusBefore,
  );
  if (record.previous) {
    await resumePreviousTime(tx, tenantId, record.previous);
  }
  await restoreOrderAfterStart(tx, domainEventStore, params, record);
}

/**
 * The time closed by the completion runs on, unless the mechanic already works on something else or is no longer
 * clocked in: order time must lie inside the attendance (AUT-1492).
 */
async function reopenClosedTime(
  tx: Prisma.TransactionClient,
  { tenantId, mechanicId }: UndoTaskActionParams,
  entryId: string,
): Promise<void> {
  await ensureMechanicClockedIn(tx, {
    tenantId,
    employeeId: mechanicId,
    clockIn: false,
  });
  const running = await tx.laborEntry.findFirst({
    where: { tenant_id: tenantId, employee_id: mechanicId, ended_at: null },
    select: { workshop_task_id: true },
  });
  if (running) {
    throw new ConflictException({
      code: LABOR_ENTRY_ALREADY_OPEN,
      message: 'Another time is already running.',
      runningTaskId: running.workshop_task_id,
    });
  }
  expectOne(
    await tx.laborEntry.updateMany({
      where: { id: entryId, tenant_id: tenantId, ended_at: { not: null } },
      data: { ended_at: null },
    }),
  );
}

async function undoComplete(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: UndoTaskActionParams,
  record: MechanicCompleteRecord,
  orderStatus: WorkshopOrderStatus,
): Promise<void> {
  const { tenantId, orderId, taskId } = params;
  // Someone else finished the order after this task: that is for the office.
  if (!record.completedOrder && orderStatus === WorkshopOrderStatus.COMPLETED) {
    notPossible();
  }
  await moveTask(
    tx,
    tenantId,
    taskId,
    WorkshopTaskStatus.DONE,
    record.taskStatusBefore,
  );
  if (record.closedEntryId) {
    await reopenClosedTime(tx, params, record.closedEntryId);
  }
  if (!record.completedOrder) return;
  await moveOrder(
    tx,
    domainEventStore,
    params,
    WorkshopOrderStatus.COMPLETED,
    WorkshopOrderStatus.IN_PROGRESS,
  );
  await reopenNoticesAfterCompletionUndo(
    tx,
    tenantId,
    orderId,
    record.plannedNoticeIds,
  );
}

async function findUndoable(
  tx: Prisma.TransactionClient,
  { tenantId, taskId, mechanicId, action }: UndoTaskActionParams,
): Promise<{ record: MechanicActionRecord; at: Date }> {
  const last = await findLastMechanicAction(tx, { tenantId, taskId });
  if (
    !last ||
    last.record.action !== action ||
    last.record.mechanicId !== mechanicId
  ) {
    return notPossible();
  }
  if (Date.now() - last.at.getTime() > UNDO_WINDOW_MS) {
    refuse(MECHANIC_UNDO_EXPIRED, 'Too late to undo: ask the office.');
  }
  return last;
}

/**
 * AUT-3209: takes back the last start (or switch) or completion of a task, in the caller's transaction.
 * Returns the ids of the tasks that changed.
 */
export async function undoMechanicAction(
  tx: Prisma.TransactionClient,
  domainEventStore: DomainEventStoreService,
  params: UndoTaskActionParams,
): Promise<string[]> {
  const { tenantId, siteId, orderId, taskId } = params;
  const peek = await findUndoable(tx, params);
  const previousTaskId =
    peek.record.action === 'START' ? peek.record.previous?.taskId : undefined;
  const taskIds = previousTaskId ? [taskId, previousTaskId] : [taskId];
  // Same lock order as a completion: task rows, then the completion lock, then the order row.
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    ids: taskIds,
  });
  await lockOrderForTaskCompletion(tx, tenantId, orderId);
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_orders',
    tenantId,
    ids: [orderId],
  });
  // Read again under the locks: a second tap finds the undo and stops.
  const { record, at } = await findUndoable(tx, params);
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      status: true,
      vehicle_handed_over_at: true,
      car_with_customer_since: true,
    },
  });
  if (!order || order.status === WorkshopOrderStatus.CANCELLED) {
    return notPossible();
  }
  // AUT-4621: no time runs on a car the customer has.
  if (order.car_with_customer_since) locked();
  await assertNotLocked(tx, params, order, record, at);

  if (record.action === 'START') {
    await undoStart(tx, domainEventStore, params, record);
  } else {
    await undoComplete(tx, domainEventStore, params, record, order.status);
  }
  await logMechanicUndo(tx, { tenantId, taskId }, record);
  return taskIds;
}
