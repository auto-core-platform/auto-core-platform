import { BadRequestException, Injectable } from '@nestjs/common';
import { EmployeeRole, NotificationEventType } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PushRoleDefaultDto,
  PushTeamMemberDto,
  UpdatePushRoleDefaultDto,
} from './dto/push.dto.js';
import { PUSH_DEFAULT_ROLES, PUSH_USER_EVENT_TYPES } from './push.constants.js';

/**
 * Tenant defaults per role and the team overview (AUT-2214). A default only applies to people who never saved their
 * own settings (`PushPreference.customized`); a personal choice, also "everything off", always wins.
 */
@Injectable()
export class PushDefaultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async listRoleDefaults(): Promise<PushRoleDefaultDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.pushRoleDefault.findMany({
      where: { tenant_id: tenantId },
    });
    const byRole = new Map(rows.map((row) => [row.role, row.enabled_events]));
    return PUSH_DEFAULT_ROLES.map((role) => ({
      role,
      enabledEvents: pickUserEvents(byRole.get(role) ?? []),
    }));
  }

  async updateRoleDefault(
    role: EmployeeRole,
    dto: UpdatePushRoleDefaultDto,
  ): Promise<PushRoleDefaultDto> {
    if (!(PUSH_DEFAULT_ROLES as readonly EmployeeRole[]).includes(role)) {
      throw new BadRequestException('No push default for this role');
    }
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.pushRoleDefault.upsert({
      where: { tenant_id_role: { tenant_id: tenantId, role } },
      create: { tenant_id: tenantId, role, enabled_events: dto.enabledEvents },
      update: { enabled_events: dto.enabledEvents },
    });
    return { role, enabledEvents: dto.enabledEvents };
  }

  /** Active employees with a login: whether a device is registered and which events apply to them now. */
  async teamOverview(): Promise<PushTeamMemberDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const employees = await this.prisma.employee.findMany({
      where: { tenant_id: tenantId, is_active: true, user_id: { not: null } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, role: true, user_id: true },
    });
    const userIds = employees.flatMap((employee) =>
      employee.user_id ? [employee.user_id] : [],
    );
    const [preferences, defaults, devices] = await Promise.all([
      this.prisma.pushPreference.findMany({
        where: { tenant_id: tenantId, user_id: { in: userIds } },
        select: { user_id: true, enabled_events: true, customized: true },
      }),
      this.prisma.pushRoleDefault.findMany({ where: { tenant_id: tenantId } }),
      this.prisma.pushDevice.groupBy({
        by: ['user_id'],
        where: {
          tenant_id: tenantId,
          user_id: { in: userIds },
          revoked_at: null,
        },
      }),
    ]);
    const preferenceByUser = new Map(
      preferences.map((row) => [row.user_id, row]),
    );
    const defaultByRole = new Map(
      defaults.map((row) => [row.role, row.enabled_events]),
    );
    const withDevice = new Set(devices.map((row) => row.user_id));
    return employees.map((employee) => {
      const preference = employee.user_id
        ? preferenceByUser.get(employee.user_id)
        : undefined;
      const personal = preference?.customized === true;
      return {
        employeeId: employee.id,
        name: employee.name,
        role: employee.role,
        deviceRegistered: employee.user_id
          ? withDevice.has(employee.user_id)
          : false,
        activeEvents: pickUserEvents(
          personal
            ? preference.enabled_events
            : (defaultByRole.get(employee.role) ??
                preference?.enabled_events ??
                []),
        ),
        source: personal ? 'PERSONAL' : 'ROLE_DEFAULT',
      };
    });
  }
}

function pickUserEvents(
  events: NotificationEventType[],
): NotificationEventType[] {
  return PUSH_USER_EVENT_TYPES.filter((event) => events.includes(event));
}
