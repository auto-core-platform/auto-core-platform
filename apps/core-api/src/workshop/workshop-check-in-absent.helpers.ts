import { ConflictException } from '@nestjs/common';
import type {
  WorkshopCheckIn,
  WorkshopCheckInAbsenceReason,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

/**
 * The staff member named on a record completed without the customer: the employee of this tenant, else the
 * user's own name. Never the e-mail address, because the customer gets the record.
 */
export async function findCheckInRecorderName(
  prisma: Pick<PrismaService, 'employee' | 'user'>,
  tenantId: string,
  authUser: Pick<AuthenticatedUser, 'userId' | 'email'> | null | undefined,
): Promise<string | null> {
  if (!authUser?.userId) return null;
  // `userId` is the Firebase uid; the same match as `resolveActiveEmployeeIdForAuthUser`.
  const identity = {
    OR: [{ firebaseUid: authUser.userId }, { email: authUser.email }],
  };
  const employee = await prisma.employee.findFirst({
    where: { tenant_id: tenantId, user: identity },
    select: { name: true },
  });
  if (employee?.name.trim()) return employee.name.trim();
  const user = await prisma.user.findFirst({
    where: identity,
    select: { firstName: true, lastName: true },
  });
  return (
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || null
  );
}

/** A repeated request is answered with the record; any other evidence on it is a conflict. */
export function assertCompletedAbsenceMatches(
  completed: WorkshopCheckIn,
  reason: WorkshopCheckInAbsenceReason,
): void {
  if (completed.customer_absent_reason !== reason) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
      message: 'Check-in was already completed with different evidence.',
    });
  }
}
