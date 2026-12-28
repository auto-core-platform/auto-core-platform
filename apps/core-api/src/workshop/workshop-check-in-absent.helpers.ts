import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  WorkshopCheckIn,
  WorkshopCheckInAbsenceReason,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CHECK_IN_MEDIA_UPLOADER_REQUIRED_MESSAGE } from './workshop-check-in-media-attribution.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

/**
 * The staff member named on a record completed without the customer: the active employee of this tenant,
 * else the user's own name. Never the e-mail address, because the customer gets the record. The name stands
 * in for the signature, so without one the record must not be frozen.
 */
export async function requireCheckInRecorderName(
  prisma: Pick<PrismaService, 'employee' | 'user'>,
  tenantId: string,
  authUser: Pick<AuthenticatedUser, 'userId' | 'email'> | null | undefined,
): Promise<string> {
  const name = authUser?.userId
    ? await findRecorderName(prisma, tenantId, authUser)
    : null;
  if (!name) {
    throw new UnprocessableEntityException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_MEDIA_UPLOADER_REQUIRED,
      message: CHECK_IN_MEDIA_UPLOADER_REQUIRED_MESSAGE,
    });
  }
  return name;
}

async function findRecorderName(
  prisma: Pick<PrismaService, 'employee' | 'user'>,
  tenantId: string,
  authUser: Pick<AuthenticatedUser, 'userId' | 'email'>,
): Promise<string | null> {
  // `userId` is the Firebase uid; the same match as `resolveActiveEmployeeIdForAuthUser`.
  const identity = {
    OR: [{ firebaseUid: authUser.userId }, { email: authUser.email }],
  };
  const employee = await prisma.employee.findFirst({
    where: { tenant_id: tenantId, is_active: true, user: identity },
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
