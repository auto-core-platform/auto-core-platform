import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { toDateOnlyString } from './hr-work-schedule.mapper.js';

/** AUT-3042: another version blocks the date; names its date as `conflictingEffectiveFrom`. */
export const HR_WORK_SCHEDULE_VERSION_CONFLICT =
  'HR_WORK_SCHEDULE_VERSION_CONFLICT';
/** AUT-3042: the version already applies, so it can be neither deleted nor moved. */
export const HR_WORK_SCHEDULE_VERSION_STARTED =
  'HR_WORK_SCHEDULE_VERSION_STARTED';

/**
 * A new or moved version may not touch a version that already applies (`today` or earlier)
 * and may not share a date with any other version. Versions that start later do not block it.
 */
export async function assertScheduleDateFree(
  transaction: Prisma.TransactionClient,
  params: {
    tenantId: string;
    employeeId: string;
    effectiveFrom: Date;
    today: Date;
    excludeScheduleId?: string;
  },
): Promise<void> {
  const blocker = await transaction.employeeWorkSchedule.findFirst({
    where: {
      tenant_id: params.tenantId,
      employee_id: params.employeeId,
      ...(params.excludeScheduleId
        ? { id: { not: params.excludeScheduleId } }
        : {}),
      effective_from: { gte: params.effectiveFrom },
      OR: [
        { effective_from: { lte: params.today } },
        { effective_from: params.effectiveFrom },
      ],
    },
    orderBy: { effective_from: 'desc' },
    select: { effective_from: true },
  });
  if (blocker) {
    throw new ConflictException({
      code: HR_WORK_SCHEDULE_VERSION_CONFLICT,
      message:
        'effectiveFrom must be later than every work schedule version that already applies.',
      conflictingEffectiveFrom: toDateOnlyString(blocker.effective_from),
    });
  }
}

export function assertScheduleVersionNotStarted(
  effectiveFrom: Date,
  today: Date,
): void {
  if (effectiveFrom <= today) {
    throw new ConflictException({
      code: HR_WORK_SCHEDULE_VERSION_STARTED,
      message:
        'A work schedule version that already applies cannot be moved or deleted.',
      conflictingEffectiveFrom: toDateOnlyString(effectiveFrom),
    });
  }
}
