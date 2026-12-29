import { ConflictException } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleNoticeStatus,
  WorkshopTaskStatus,
  type VehicleNotice,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { writeNoticeAudit } from './vehicle-notice-audit.js';
import { noticeTaskTitle } from './vehicle-notice-task-title.js';

function plannedNotices(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
) {
  return tx.vehicleNotice.findMany({
    where: {
      tenant_id: tenantId,
      status: VehicleNoticeStatus.OPEN,
      resolved_workshop_order_id: orderId,
    },
  });
}

async function closeNotice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  before: VehicleNotice,
): Promise<boolean> {
  const actorUserId = TenantContextStorage.getUser()?.userId ?? null;
  const resolvedAt = new Date();
  const { count } = await tx.vehicleNotice.updateMany({
    where: {
      id: before.id,
      tenant_id: tenantId,
      status: VehicleNoticeStatus.OPEN,
    },
    data: {
      status: VehicleNoticeStatus.DONE,
      resolved_at: resolvedAt,
      resolved_by_user_id: actorUserId,
    },
  });
  if (count === 0) {
    return false;
  }
  await writeNoticeAudit(tx, {
    tenantId,
    noticeId: before.id,
    action: AuditLogAction.UPDATE,
    before,
    after: {
      ...before,
      status: VehicleNoticeStatus.DONE,
      resolved_at: resolvedAt,
    },
  });
  return true;
}

async function unplanNotice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  before: VehicleNotice,
): Promise<void> {
  const { count } = await tx.vehicleNotice.updateMany({
    where: {
      id: before.id,
      tenant_id: tenantId,
      status: VehicleNoticeStatus.OPEN,
    },
    data: { resolved_workshop_order_id: null },
  });
  if (count > 0) {
    await writeNoticeAudit(tx, {
      tenantId,
      noticeId: before.id,
      action: AuditLogAction.UPDATE,
      before,
      after: { ...before, resolved_workshop_order_id: null },
    });
  }
}

/**
 * Closes the campaign and recall notices planned on a workshop order that has just reached
 * COMPLETED, when their campaign task is done. A planned notice without its task (deleted) is not
 * closed; it is released so it can be planned again. Runs in the order-completion transaction.
 */
export async function completeNoticesForOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<number> {
  const planned = await plannedNotices(tx, tenantId, orderId);
  if (planned.length === 0) {
    return 0;
  }
  const doneTasks = await tx.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: WorkshopTaskStatus.DONE,
      // AUT-3886: a recall the customer declined was not carried out.
      customer_declined_at: null,
    },
    select: { title: true },
  });
  const doneTitles = new Set(doneTasks.map((task) => task.title));
  let closed = 0;
  for (const notice of planned) {
    if (doneTitles.has(noticeTaskTitle(notice))) {
      closed += (await closeNotice(tx, tenantId, notice)) ? 1 : 0;
    } else {
      await unplanNotice(tx, tenantId, notice);
    }
  }
  return closed;
}

/** The notices planned on an order, kept by the mechanic completion so that its undo can restore them. */
export async function plannedNoticeIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  const planned = await plannedNotices(tx, tenantId, orderId);
  return planned.map((notice) => notice.id);
}

/** AUT-3209: the order is open again, so the notices its completion closed or released are planned again. */
export async function reopenNoticesAfterCompletionUndo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  noticeIds: string[],
): Promise<void> {
  if (noticeIds.length === 0) return;
  const notices = await tx.vehicleNotice.findMany({
    where: { tenant_id: tenantId, id: { in: noticeIds } },
  });
  const data = {
    status: VehicleNoticeStatus.OPEN,
    resolved_at: null,
    resolved_by_user_id: null,
    resolved_workshop_order_id: orderId,
  };
  for (const before of notices) {
    await tx.vehicleNotice.updateMany({
      where: { id: before.id, tenant_id: tenantId },
      data,
    });
    await writeNoticeAudit(tx, {
      tenantId,
      noticeId: before.id,
      action: AuditLogAction.UPDATE,
      before,
      after: { ...before, ...data },
    });
  }
}

/** Releases the notices planned by a campaign task that is deleted or declined, so they can be planned again. */
export async function releaseNoticesForDeletedTask(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  taskId: string,
): Promise<void> {
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId, workshop_order_id: orderId },
    select: { title: true },
  });
  if (!task) {
    return;
  }
  const planned = await plannedNotices(tx, tenantId, orderId);
  for (const notice of planned) {
    if (noticeTaskTitle(notice) === task.title) {
      await unplanNotice(tx, tenantId, notice);
    }
  }
}

/** A cancelled order will never do the work: its planned notices are open again (AUT-3659). */
export async function releaseNoticesForCancelledOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const planned = await plannedNotices(tx, tenantId, orderId);
  for (const notice of planned) {
    await unplanNotice(tx, tenantId, notice);
  }
}

/** AUT-4028: the cancellation was taken back, so its notices are planned again unless planned elsewhere. */
export async function replanNoticesForReopenedOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  noticeIds: string[],
): Promise<void> {
  if (noticeIds.length === 0) return;
  const free = {
    tenant_id: tenantId,
    status: VehicleNoticeStatus.OPEN,
    resolved_workshop_order_id: null,
  };
  const notices = await tx.vehicleNotice.findMany({
    where: { ...free, id: { in: noticeIds } },
  });
  for (const before of notices) {
    const { count } = await tx.vehicleNotice.updateMany({
      where: { ...free, id: before.id },
      data: { resolved_workshop_order_id: orderId },
    });
    if (count > 0) {
      await writeNoticeAudit(tx, {
        tenantId,
        noticeId: before.id,
        action: AuditLogAction.UPDATE,
        before,
        after: { ...before, resolved_workshop_order_id: orderId },
      });
    }
  }
}

/** The campaign task is matched to its notice by title, so that title stays while the notice is planned. */
export async function assertNoticeTaskTitleKept(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  currentTitle: string,
  nextTitle: string | undefined,
): Promise<void> {
  if (nextTitle === undefined || nextTitle === currentTitle) {
    return;
  }
  const planned = await plannedNotices(tx, tenantId, orderId);
  if (planned.some((notice) => noticeTaskTitle(notice) === currentTitle)) {
    throw new ConflictException(
      'The title of a campaign task cannot be changed while its notice is planned.',
    );
  }
}
