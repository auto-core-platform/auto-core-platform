import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
} from '@prisma/client';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';

/**
 * In-app notice for the parts staff that a mechanic requested a part on a task (AUT-1483). Internal
 * only; it is written in the transaction of the line insert, so it is durable. The new line id is the
 * occurrence: one request, one notice. The payload carries no price.
 */
export function buildPartRequestedNotification(params: {
  tenantId: string;
  taskId: string;
  workshopOrderId: string;
  lineItemId: string;
  mechanicEmployeeId: string;
  itemNo: string;
  qty: number;
  catalogLinked: boolean;
}): EnqueueNotificationInput {
  return {
    tenantId: params.tenantId,
    eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
    occurrenceId: params.lineItemId,
    channel: NotificationChannel.IN_APP,
    recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
    recipientKey: 'parts-staff',
    workshopOrderId: params.workshopOrderId,
    sourceEntityType: 'WorkshopTaskLineItem',
    sourceEntityId: params.lineItemId,
    payload: {
      taskId: params.taskId,
      workshopOrderId: params.workshopOrderId,
      lineItemId: params.lineItemId,
      mechanicEmployeeId: params.mechanicEmployeeId,
      itemNo: params.itemNo,
      qty: params.qty,
      catalogLinked: params.catalogLinked,
    },
  };
}
