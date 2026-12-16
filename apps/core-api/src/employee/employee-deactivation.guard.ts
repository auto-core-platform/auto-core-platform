import { ConflictException } from '@nestjs/common';
import { AttendanceEventType } from '@prisma/client';
import { EFFECTIVE_ATTENDANCE_WHERE } from '../hr/hr-attendance-sequence.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const EMPLOYEE_CLOCKED_IN_CODE = 'EMPLOYEE_CLOCKED_IN';

/**
 * AUT-2590: an employee can only be deactivated once the shift is over
 * (last effective attendance event is CLOCK_OUT, or none) and no labor entry is open.
 * Otherwise nobody could see or close the shift afterwards without reactivating.
 */
export async function assertCanDeactivate(
  prisma: PrismaService,
  tenantId: string,
  employee: { id: string; name: string },
): Promise<void> {
  const [latest, openLabor] = await Promise.all([
    prisma.attendanceEvent.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: employee.id,
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select: { type: true },
    }),
    prisma.laborEntry.count({
      where: { tenant_id: tenantId, employee_id: employee.id, ended_at: null },
    }),
  ]);
  const clockedIn = latest && latest.type !== AttendanceEventType.CLOCK_OUT;
  if (clockedIn || openLabor > 0) {
    throw new ConflictException({
      code: EMPLOYEE_CLOCKED_IN_CODE,
      message: 'Mitarbeiter ist eingestempelt, bitte zuerst ausstempeln',
      employeeName: employee.name,
    });
  }
}
