import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findSettingsSite } from '../site/settings-site.js';
import { SiteContextService } from '../site/site-context.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { HrIdentityService } from './hr-identity.service.js';
import {
  currentScheduleByEmployee,
  toScheduleDateOnly,
} from './hr-work-schedule.mapper.js';

/** Prisma filter on an employee id; undefined does not limit. */
export type EmployeeIdFilter = string | { in: string[] } | undefined;

/**
 * Whose HR data the caller may see and change (AUT-4928). The work schedule in force today decides the site of an
 * employee, before the first version that first one. Without a schedule or site an employee belongs to all sites,
 * and everybody sees themselves. Access to all active sites lifts the limit, so nobody of a closed site is lost.
 */
@Injectable()
export class HrSiteScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly identity: HrIdentityService,
  ) {}

  /** For lists: employees of other sites are left out, also when one of them is asked for. */
  async employeeFilter(requestedId?: string): Promise<EmployeeIdFilter> {
    const tenantId = await this.tenantContext.getTenantId();
    const [authorizedSiteIds, activeSites] = await Promise.all([
      this.siteContext.listAuthorizedSiteIds(),
      this.prisma.site.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true },
      }),
    ]);
    const authorized = new Set(authorizedSiteIds);
    if (activeSites.every((site) => authorized.has(site.id))) {
      return requestedId;
    }
    return { in: await this.visibleIds(tenantId, authorized, requestedId) };
  }

  /** For one employee: another site answers like an unknown employee. */
  assertEmployee(
    employeeId: string,
    notFound?: (employeeId: string) => Error,
  ): Promise<void> {
    return this.assertEmployees([employeeId], notFound);
  }

  async assertEmployees(
    employeeIds: readonly string[],
    notFound: (employeeId: string) => Error = (id) =>
      new NotFoundException(`Employee ${id} not found`),
  ): Promise<void> {
    if (employeeIds.length === 0) return;
    const filter = await this.employeeFilter(
      employeeIds.length === 1 ? employeeIds[0] : undefined,
    );
    if (typeof filter !== 'object') return;
    const foreign = employeeIds.find((id) => !filter.in.includes(id));
    if (foreign) throw notFound(foreign);
  }

  private async visibleIds(
    tenantId: string,
    authorized: ReadonlySet<string>,
    requestedId: string | undefined,
  ): Promise<string[]> {
    const [employees, schedules, settings, myId] = await Promise.all([
      this.prisma.employee.findMany({
        where: { tenant_id: tenantId, id: requestedId },
        select: { id: true },
      }),
      this.prisma.employeeWorkSchedule.findMany({
        where: { tenant_id: tenantId, employee_id: requestedId },
        orderBy: { effective_from: 'asc' },
        select: { employee_id: true, effective_from: true, site_id: true },
      }),
      findSettingsSite(this.prisma, tenantId),
      this.identity.findMyEmployeeId(),
    ]);
    const today = toScheduleDateOnly(
      formatLocalDate(new Date(), settings?.timezone ?? 'Europe/Vienna'),
    );
    const current = currentScheduleByEmployee(schedules, today);
    return employees
      .map(({ id }) => id)
      .filter((id) => {
        const siteId = current.get(id)?.site_id;
        return id === myId || !siteId || authorized.has(siteId);
      });
  }
}
