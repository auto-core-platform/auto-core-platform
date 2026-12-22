import {
  LeaveNoticeKind,
  LeaveNoticeScope,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type LeaveNotice,
  type Prisma,
} from '@prisma/client';
import { buildNotificationOutboxRow } from '../notifications/notification-outbox.rows.js';
import type { LeaveNoticeResponseDto } from './dto/hr-leave.dto.js';
import { formatUtcDateOnly } from './hr-leave.helpers.js';

export interface RecordLeaveNoticeInput {
  tenantId: string;
  leaveRequestId: string;
  employeeId: string;
  scope: LeaveNoticeScope;
  kind: LeaveNoticeKind;
  startOn: Date;
  endOn: Date;
  reason?: string | null;
  occurrenceSuffix?: string;
}

function outboxEventForNoticeKind(
  kind: LeaveNoticeKind,
): NotificationEventType {
  switch (kind) {
    case LeaveNoticeKind.APPROVED:
    case LeaveNoticeKind.REJECTED:
      return NotificationEventType.LEAVE_REQUEST_DECIDED;
    case LeaveNoticeKind.UPDATED:
      return NotificationEventType.LEAVE_REQUEST_UPDATED;
    case LeaveNoticeKind.CANCELLED_BY_OFFICE:
    case LeaveNoticeKind.CANCELLED_BY_EMPLOYEE:
      return NotificationEventType.LEAVE_REQUEST_CANCELLED;
  }
}

/**
 * Records an unread in-app leave notice and its NotificationOutbox audit row
 * inside the caller's transaction.
 */
export async function recordLeaveNoticeInTx(
  tx: Prisma.TransactionClient,
  input: RecordLeaveNoticeInput,
  now: Date = new Date(),
): Promise<void> {
  const notice = await tx.leaveNotice.create({
    data: {
      tenant_id: input.tenantId,
      leave_request_id: input.leaveRequestId,
      employee_id: input.employeeId,
      scope: input.scope,
      kind: input.kind,
      start_on: input.startOn,
      end_on: input.endOn,
      reason: input.reason?.trim() || null,
    },
  });
  await tx.notificationOutbox.createMany({
    data: [
      buildNotificationOutboxRow(
        {
          tenantId: input.tenantId,
          eventType: outboxEventForNoticeKind(input.kind),
          occurrenceId: input.occurrenceSuffix
            ? `${input.leaveRequestId}:${input.occurrenceSuffix}:${notice.id}`
            : `${input.leaveRequestId}:${notice.id}`,
          channel: NotificationChannel.IN_APP,
          recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
          recipientKey:
            input.scope === LeaveNoticeScope.MANAGER
              ? 'managers'
              : `employee:${input.employeeId}`,
          sourceEntityType: 'LeaveRequest',
          sourceEntityId: input.leaveRequestId,
          payload: {
            leaveNoticeId: notice.id,
            kind: input.kind,
            startOn: formatUtcDateOnly(input.startOn),
            endOn: formatUtcDateOnly(input.endOn),
            reason: notice.reason,
          },
        },
        now,
      ),
    ],
    skipDuplicates: true,
  });
}

/** Records an IN_APP outbox row when a self-booked leave request needs approval. */
export async function recordLeaveRequestedOutboxInTx(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    leaveRequestId: string;
    employeeId: string;
    startOn: Date;
    endOn: Date;
  },
  now: Date = new Date(),
): Promise<void> {
  await tx.notificationOutbox.createMany({
    data: [
      buildNotificationOutboxRow(
        {
          tenantId: params.tenantId,
          eventType: NotificationEventType.LEAVE_REQUEST_CREATED,
          occurrenceId: params.leaveRequestId,
          channel: NotificationChannel.IN_APP,
          recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
          recipientKey: 'managers',
          sourceEntityType: 'LeaveRequest',
          sourceEntityId: params.leaveRequestId,
          payload: {
            employeeId: params.employeeId,
            startOn: formatUtcDateOnly(params.startOn),
            endOn: formatUtcDateOnly(params.endOn),
          },
        },
        now,
      ),
    ],
    skipDuplicates: true,
  });
}

export function toLeaveNoticeDto(
  row: LeaveNotice & { employee?: { name: string } | null },
): LeaveNoticeResponseDto {
  return {
    id: row.id,
    leaveRequestId: row.leave_request_id,
    employeeId: row.employee_id,
    ...(row.employee ? { employeeName: row.employee.name } : {}),
    scope: row.scope,
    kind: row.kind,
    startOn: formatUtcDateOnly(row.start_on),
    endOn: formatUtcDateOnly(row.end_on),
    reason: row.reason,
    createdAt: row.createdAt,
  };
}
