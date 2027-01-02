import { ForbiddenException, Injectable } from '@nestjs/common';
import { EmployeeRole, type Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export interface ResolvedEmployeeMe {
  id: string;
  name: string;
  role: EmployeeRole;
  hired_on: Date | null;
  annual_leave_minutes: number;
}

function linkedAccount(user: {
  userId: string;
  email?: string | null;
}): Prisma.UserWhereInput {
  return {
    OR: [
      { firebaseUid: user.userId },
      ...(user.email ? [{ email: user.email }] : []),
    ],
  };
}

@Injectable()
export class HrIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async resolveMe(): Promise<ResolvedEmployeeMe> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.userId) {
      throw new ForbiddenException('No employee record linked to this account');
    }

    const tenantId = await this.tenantContext.getTenantId();

    const employee = await this.prisma.employee.findFirst({
      where: {
        tenant_id: tenantId,
        is_active: true,
        user: linkedAccount(user),
      },
      select: {
        id: true,
        name: true,
        role: true,
        hired_on: true,
        annual_leave_minutes: true,
      },
    });

    if (!employee) {
      throw new ForbiddenException('No employee record linked to this account');
    }

    return employee;
  }

  /** Null when no active employee is linked to the account. */
  async findMyEmployeeId(): Promise<string | null> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.userId) return null;
    const employee = await this.prisma.employee.findFirst({
      where: {
        tenant_id: await this.tenantContext.getTenantId(),
        is_active: true,
        user: linkedAccount(user),
      },
      select: { id: true },
    });
    return employee?.id ?? null;
  }

  /** Who may read the month report of the whole team (hr.attendance.report.read). */
  assertAttendanceReportReader(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (
      role !== 'OWNER' &&
      role !== 'ADMIN' &&
      role !== 'ACCOUNTING' &&
      !TenantContextStorage.isGrantedByCustomRole()
    ) {
      throw new ForbiddenException('Attendance report access is required.');
    }
  }

  /**
   * Entry notes, void reasons, change history and the non-break hints (AUT-3018). The payroll report right alone
   * does not show them; a custom role needs the attendance read right.
   */
  seesAttendanceDetails(): boolean {
    return (
      this.isOwnerAdminRole() ||
      TenantContextStorage.getCustomRolePermissions().has('hr.attendance.read')
    );
  }

  /**
   * Another employee's leave on an own-leave route: the own right that opened the route is not enough, a custom
   * role needs a team leave right.
   */
  assertOtherEmployeeLeave(): void {
    const custom = TenantContextStorage.getCustomRolePermissions();
    if (
      !this.isOwnerAdminRole() &&
      ![
        'hr.leave.read',
        'hr.leave.create',
        'hr.leave.decide',
        'hr.leave.update',
      ].some((right) => custom.has(right))
    ) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }

  isOwnerAdmin(): boolean {
    return (
      this.isOwnerAdminRole() || TenantContextStorage.isGrantedByCustomRole()
    );
  }

  private isOwnerAdminRole(): boolean {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return role === 'OWNER' || role === 'ADMIN';
  }

  /** Company settings, which no operation permission opens: owners and admins only. */
  assertTenantAdminRole(): void {
    if (!this.isOwnerAdminRole()) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }

  assertOwnerAdmin(): void {
    if (!this.isOwnerAdmin()) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }
}
