import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  type Prisma,
} from '@prisma/client';
import {
  buildNotificationOutboxRow,
  type EnqueueNotificationInput,
} from '../notifications/notification-outbox.rows.js';
import type { PushNotifierService } from '../push/push-notifier.service.js';

/** A part line that is still waiting for the parts desk; cancelled lines never block. */
const NOT_YET_STAGED: ReadonlySet<WorkshopPartLineExecutionStatus | null> =
  new Set([
    null,
    WorkshopPartLineExecutionStatus.REQUESTED,
    WorkshopPartLineExecutionStatus.PENDING_PICK,
  ]);

/**
 * In-app notice for the assigned mechanic that every part of a task is staged (AUT-2054). Internal only. The
 * task's `line_items_version` after the pick is the occurrence, so one transition writes one notice.
 */
export function buildPartsReadyNotification(params: {
  tenantId: string;
  taskId: string;
  workshopOrderId: string;
  mechanicEmployeeId: string;
  lineItemsVersion: number;
  stagingToteCode: string | null;
}): EnqueueNotificationInput {
  return {
    tenantId: params.tenantId,
    eventType: NotificationEventType.WORKSHOP_PARTS_READY,
    occurrenceId: `${params.taskId}:${params.lineItemsVersion}`,
    channel: NotificationChannel.IN_APP,
    recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
    recipientKey: `employee:${params.mechanicEmployeeId}`,
    workshopOrderId: params.workshopOrderId,
    sourceEntityType: 'WorkshopTask',
    sourceEntityId: params.taskId,
    payload: {
      taskId: params.taskId,
      workshopOrderId: params.workshopOrderId,
      stagingToteCode: params.stagingToteCode,
    },
  };
}

/**
 * Call inside the pick transaction, after the line statuses and task versions were updated. Writes one notice per
 * task whose part lines are all staged or issued and that has an assigned mechanic (task mechanic wins over the
 * order's), as in-app record and as push for mechanics who switched the event on. A repeated write for the same
 * version is a no-op. Returns the new push rows; wake them after the commit.
 */
export async function enqueuePartsReadyNotices(
  tx: Prisma.TransactionClient,
  pushNotifier: Pick<PushNotifierService, 'enqueueInTx'>,
  params: { tenantId: string; siteId: string; taskIds: readonly string[] },
  now: Date = new Date(),
): Promise<string[]> {
  const { tenantId, siteId, taskIds } = params;
  if (taskIds.length === 0) return [];
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, id: { in: [...taskIds] } },
    select: {
      id: true,
      mechanic_id: true,
      line_items_version: true,
      workshop_order: {
        select: {
          id: true,
          mechanic_id: true,
          stagingLocation: { select: { code: true } },
        },
      },
      line_items: {
        where: {
          tenant_id: tenantId,
          type: WorkshopLineItemType.PART,
          // AUT-4089: an excluded free-text part is not waiting for the parts desk.
          NOT: { catalog_item_id: null, pick_excluded: true },
          OR: [
            { part_execution_status: null },
            {
              part_execution_status: {
                not: WorkshopPartLineExecutionStatus.CANCELLED,
              },
            },
          ],
        },
        select: { part_execution_status: true },
      },
    },
  });
  const inputs = tasks.flatMap((task) => {
    const mechanicId = task.mechanic_id ?? task.workshop_order.mechanic_id;
    const lines = task.line_items;
    if (
      !mechanicId ||
      lines.length === 0 ||
      lines.some((line) => NOT_YET_STAGED.has(line.part_execution_status))
    ) {
      return [];
    }
    return [
      buildPartsReadyNotification({
        tenantId,
        taskId: task.id,
        workshopOrderId: task.workshop_order.id,
        mechanicEmployeeId: mechanicId,
        lineItemsVersion: task.line_items_version,
        stagingToteCode: task.workshop_order.stagingLocation?.code ?? null,
      }),
    ];
  });
  if (inputs.length === 0) return [];
  await tx.notificationOutbox.createMany({
    data: inputs.map((input) => buildNotificationOutboxRow(input, now)),
    skipDuplicates: true,
  });
  const pushRowIds: string[] = [];
  for (const input of inputs) {
    const mechanicId = input.recipientKey.slice('employee:'.length);
    pushRowIds.push(
      ...(await pushNotifier.enqueueInTx(
        tx,
        {
          tenantId,
          siteId,
          workshopOrderId: input.workshopOrderId ?? '',
          eventType: NotificationEventType.WORKSHOP_PARTS_READY,
          occurrenceId: input.occurrenceId,
          extraEmployeeIds: [mechanicId],
          sourceEntityType: 'WorkshopTask',
          sourceEntityId: input.sourceEntityId ?? undefined,
        },
        now,
      )),
    );
  }
  return pushRowIds;
}
