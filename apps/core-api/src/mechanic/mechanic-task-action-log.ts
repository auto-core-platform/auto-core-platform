import {
  AuditActorType,
  AuditLogAction,
  type Prisma,
  type WorkshopOrderStatus,
  type WorkshopTaskStatus,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export const MECHANIC_ACTION_SOURCE = 'mechanic.task.action';
export const MECHANIC_UNDO_SOURCE = 'mechanic.task.undo';

/** What a start or switch changed, so that "Rückgängig" can put it back (AUT-3209). */
export interface MechanicStartRecord {
  action: 'START';
  mechanicId: string;
  startedEntryId: string;
  taskStatusBefore: WorkshopTaskStatus;
  /** Set when this start moved the order to IN_PROGRESS. */
  orderStatusBefore: WorkshopOrderStatus | null;
  rescheduleNoticeFrom: string | null;
  /** The running time a switch ended. */
  previous: {
    entryId: string;
    taskId: string;
    statusBefore: WorkshopTaskStatus;
    statusAfter: WorkshopTaskStatus;
  } | null;
}

export interface MechanicCompleteRecord {
  action: 'COMPLETE';
  mechanicId: string;
  taskStatusBefore: WorkshopTaskStatus;
  closedEntryId: string | null;
  completedOrder: boolean;
  /** Campaign notices planned on the order before it was completed. */
  plannedNoticeIds: string[];
}

export type MechanicActionRecord = MechanicStartRecord | MechanicCompleteRecord;

type LogRef = { tenantId: string; taskId: string };

async function writeLog(
  tx: Prisma.TransactionClient,
  { tenantId, taskId }: LogRef,
  source: string,
  before: Prisma.InputJsonObject,
  after: Prisma.InputJsonObject,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: tenantId,
      entity_type: 'WorkshopTask',
      entity_id: taskId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source,
      occurred_at: new Date(),
      before,
      after,
    },
  });
}

export async function logMechanicAction(
  tx: Prisma.TransactionClient,
  ref: LogRef,
  record: MechanicActionRecord,
): Promise<void> {
  await writeLog(
    tx,
    ref,
    MECHANIC_ACTION_SOURCE,
    { status: record.taskStatusBefore },
    {
      status: record.action === 'START' ? 'IN_PROGRESS' : 'DONE',
      record: record as unknown as Prisma.InputJsonObject,
    },
  );
}

export async function logMechanicUndo(
  tx: Prisma.TransactionClient,
  ref: LogRef,
  record: MechanicActionRecord,
): Promise<void> {
  await writeLog(
    tx,
    ref,
    MECHANIC_UNDO_SOURCE,
    { status: record.action === 'START' ? 'IN_PROGRESS' : 'DONE' },
    { status: record.taskStatusBefore, undone: record.action },
  );
}

/** The newest action of the task that has not been taken back, with its time. */
export async function findLastMechanicAction(
  tx: Prisma.TransactionClient,
  { tenantId, taskId }: LogRef,
): Promise<{ record: MechanicActionRecord; at: Date } | null> {
  const row = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'WorkshopTask',
      entity_id: taskId,
      source: { in: [MECHANIC_ACTION_SOURCE, MECHANIC_UNDO_SOURCE] },
    },
    orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    select: { source: true, after: true, occurred_at: true },
  });
  if (!row || row.source !== MECHANIC_ACTION_SOURCE) {
    return null;
  }
  const { record } = row.after as unknown as { record: MechanicActionRecord };
  return { record, at: row.occurred_at };
}

/** State of the order before a start; call with the order row locked. */
export async function readOrderBeforeStart(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<{
  status: WorkshopOrderStatus | null;
  rescheduleNoticeFrom: string | null;
}> {
  // site-scope-exempt: the order of the task the caller already resolved and locked in this transaction
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: { status: true, reschedule_notice_from_start_at: true },
  });
  return {
    status: order?.status ?? null,
    rescheduleNoticeFrom:
      order?.reschedule_notice_from_start_at?.toISOString() ?? null,
  };
}

/** The order status to restore: only when the start itself moved the order to IN_PROGRESS. */
export function orderStatusStartedFrom(
  status: WorkshopOrderStatus | null,
): WorkshopOrderStatus | null {
  return status === 'SCHEDULED' || status === 'INTAKE' ? status : null;
}
