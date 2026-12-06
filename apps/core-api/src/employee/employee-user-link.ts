import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

export const EMPLOYEE_USER_ALREADY_LINKED_CODE = 'EMPLOYEE_USER_ALREADY_LINKED';
export const EMPLOYEE_USER_NOT_TENANT_MEMBER_CODE =
  'EMPLOYEE_USER_NOT_TENANT_MEMBER';

export function employeeUserAlreadyLinked(): ConflictException {
  return new ConflictException({
    code: EMPLOYEE_USER_ALREADY_LINKED_CODE,
    message: 'This user account is already linked to another employee.',
  });
}

/**
 * AUT-1391: a login may only be linked to an employee when it is an active
 * member of the same tenant and not yet linked to another employee.
 */
export async function assertUserLinkable(
  prisma: Pick<PrismaService, 'tenantMember' | 'employee'>,
  tenantId: string,
  userId: string | null | undefined,
  employeeId?: string,
): Promise<void> {
  if (!userId) {
    return;
  }
  const member = await prisma.tenantMember.findFirst({
    where: { tenant_id: tenantId, user_id: userId, is_active: true },
    select: { id: true },
  });
  if (!member) {
    throw new UnprocessableEntityException({
      code: EMPLOYEE_USER_NOT_TENANT_MEMBER_CODE,
      message: 'The user account is not an active member of this tenant.',
    });
  }
  const linked = await prisma.employee.findFirst({
    where: {
      tenant_id: tenantId,
      user_id: userId,
      ...(employeeId ? { id: { not: employeeId } } : {}),
    },
    select: { id: true },
  });
  if (linked) {
    throw employeeUserAlreadyLinked();
  }
}
