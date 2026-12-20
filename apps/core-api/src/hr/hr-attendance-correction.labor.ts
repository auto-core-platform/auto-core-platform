import {
  AuditLogAction,
  AttendanceEventSource,
  AttendanceEventType,
  LaborPauseReason,
  type AttendanceEvent,
  type Prisma,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';

/** The attendance job and the labor job both run at 23:59 but read their own clock. */
const AUTO_CLOSE_SKEW_MS = 5 * 60_000;

/** True when `original` is the automatic 23:59 "leave" and the correction moves it earlier. */
function shouldShortenAutoClosedLabor(
  original: AttendanceEvent,
  next: { type: AttendanceEventType; occurredAt: Date } | null,
): next is { type: AttendanceEventType; occurredAt: Date } {
  return (
    next !== null &&
    original.source === AttendanceEventSource.AUTO_SHIFT_CLOSE &&
    original.type === AttendanceEventType.CLOCK_OUT &&
    next.type === AttendanceEventType.CLOCK_OUT &&
    next.occurredAt.getTime() < original.occurred_at.getTime()
  );
}

/**
 * AUT-3001: the automatic shift close also ended the open task time of the employee. When the manager corrects that
 * "leave" to an earlier time, the automatically ended task time ends at the same time (logged with the reason).
 * Only entries ended by `AUTO_SHIFT_CLOSE` around the old time are touched; entries that started after the new time
 * are left as they are (they show up as "check" in the order).
 */
export async function shortenAutoClosedLaborEntries(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  original: AttendanceEvent,
  next: { type: AttendanceEventType; occurredAt: Date },
  reason: string,
): Promise<number> {
  if (!shouldShortenAutoClosedLabor(original, next)) return 0;
  const tenantId = original.tenant_id;
  const employeeId = original.employee_id;
  const oldEnd = original.occurred_at;
  const newEnd = next.occurredAt;
  const entries = await tx.laborEntry.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
      started_at: { lt: newEnd },
      ended_at: {
        gt: newEnd,
        lte: new Date(oldEnd.getTime() + AUTO_CLOSE_SKEW_MS),
      },
    },
    select: { id: true, started_at: true, ended_at: true },
  });
  for (const entry of entries) {
    await tx.laborEntry.updateMany({
      where: { id: entry.id, tenant_id: tenantId },
      data: { ended_at: newEnd },
    });
    await audit.recordTenantMutation(
      {
        entityType: 'LaborEntryCorrection',
        entityId: entry.id,
        action: AuditLogAction.UPDATE,
        source: 'LABOR_ENTRY_AUTO_SHORTEN',
        before: {
          started_at: entry.started_at.toISOString(),
          ended_at: entry.ended_at?.toISOString() ?? null,
          pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
        },
        after: {
          started_at: entry.started_at.toISOString(),
          ended_at: newEnd.toISOString(),
          pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
          correction_reason: reason,
        },
      },
      tx,
    );
  }
  return entries.length;
}
