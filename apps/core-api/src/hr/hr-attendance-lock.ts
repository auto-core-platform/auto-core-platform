import { lockTextKey } from '../prisma/locks/advisory-lock.js';
import type { Prisma } from '@prisma/client';

type AttendanceLockClient = Pick<Prisma.TransactionClient, '$executeRaw'>;

/**
 * AUT-3003: every attendance writer serializes per tenant and employee with a transaction-scoped advisory lock
 * instead of Serializable isolation, which on a small table also aborted writes of unrelated employees. Take it
 * first in the transaction, before any read. The transaction must run READ COMMITTED, so the reads after the lock
 * see what the previous holder committed.
 */
export async function lockEmployeeAttendance(
  tx: AttendanceLockClient,
  tenantId: string,
  employeeId: string,
): Promise<void> {
  const key = `hr_attendance:${tenantId}:${employeeId}`;
  await lockTextKey(tx, key);
}

/** Same lock for a writer that only knows the event; an unknown event locks nothing. */
export async function lockAttendanceOfEvent(
  tx: AttendanceLockClient,
  tenantId: string,
  eventId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- AUT-3003: resolve and lock the tenant's employee in one statement.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('hr_attendance:' || tenant_id || ':' || employee_id, 0))
    FROM attendance_events WHERE tenant_id = ${tenantId} AND id = ${eventId}`;
}
