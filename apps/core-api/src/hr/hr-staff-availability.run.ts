import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import { assertMcpStaffAvailabilityAccess } from './hr-staff-availability.access.js';
import {
  isSiteClosedOnDate,
  loadLeaveDayParts,
  loadPresentNowEmployeeIds,
  loadScheduledHoursForDate,
  resolveStaffAvailabilityDate,
} from './hr-staff-availability.loaders.js';
import type { HrSiteScopeService } from './hr-site-scope.service.js';
import type { HrWorkScheduleService } from './hr-work-schedule.service.js';
import type {
  StaffAvailabilityEmployeeRow,
  StaffAvailabilityQuery,
} from './hr-staff-availability.service.js';

export async function runGetStaffAvailability(
  deps: {
    prisma: PrismaService;
    tenantContext: TenantContextService;
    siteContext: SiteContextService;
    workSchedule: HrWorkScheduleService;
    workshopSettings: WorkshopSettingsService;
    siteScope: HrSiteScopeService;
  },
  query: StaffAvailabilityQuery,
): Promise<{
  date: string;
  site_id: string;
  employees: StaffAvailabilityEmployeeRow[];
}> {
  assertMcpStaffAvailabilityAccess(deps.tenantContext);
  const tenantId = await deps.tenantContext.getTenantId();
  const siteId = query.siteId ?? (await deps.siteContext.getSiteId());
  await assertSiteAuthorized(deps.siteContext, siteId);

  const date = await resolveStaffAvailabilityDate(
    deps.workshopSettings,
    tenantId,
    siteId,
    query.date,
  );

  const employees = await deps.prisma.employee.findMany({
    where: {
      tenant_id: tenantId,
      id: await deps.siteScope.employeeFilter(),
      is_active: true,
      ...(query.role ? { role: query.role } : {}),
    },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, role: true },
  });

  if (employees.length === 0) {
    return { date, site_id: siteId, employees: [] };
  }

  const employeeIds = employees.map((row) => row.id);
  const [leaveDayParts, presentIds, scheduledHours, siteClosed] =
    await Promise.all([
      loadLeaveDayParts(deps.prisma, tenantId, employeeIds, date),
      loadPresentNowEmployeeIds(deps.prisma, tenantId, employeeIds),
      loadScheduledHoursForDate(deps.prisma, tenantId, employeeIds, date),
      isSiteClosedOnDate(
        deps.prisma,
        deps.workshopSettings,
        tenantId,
        siteId,
        date,
      ),
    ]);

  return {
    date,
    site_id: siteId,
    employees: employees.map((employee) => {
      const leaveDayPart = leaveDayParts.get(employee.id) ?? null;
      return {
        employee_id: employee.id,
        display_name: employee.name,
        role: employee.role,
        present_now: presentIds.has(employee.id),
        scheduled_hours: siteClosed
          ? '0.00'
          : (scheduledHours.get(employee.id) ?? '0.00'),
        on_leave: leaveDayPart !== null,
        leave_day_part: leaveDayPart,
      };
    }),
  };
}

async function assertSiteAuthorized(
  siteContext: SiteContextService,
  siteId: string,
): Promise<void> {
  const allowed = await siteContext.listAuthorizedSiteIds();
  if (!allowed.includes(siteId)) {
    throw new NotFoundException(`Site ${siteId} not found`);
  }
}
