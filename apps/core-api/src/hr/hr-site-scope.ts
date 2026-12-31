import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Resolves which employees are visible to a caller with `authorizedSiteIds` on `refDate` (S22).
 * Employees without a schedule or with `site_id === null` remain tenant-wide visible.
 */
export async function loadAuthorizedEmployeeIds(
  prisma: PrismaService,
  tenantId: string,
  authorizedSiteIds: readonly string[],
  refDate: Date,
  candidateEmployeeIds?: readonly string[],
): Promise<string[]> {
  if (candidateEmployeeIds && candidateEmployeeIds.length === 0) {
    return [];
  }
  const employeeIds = candidateEmployeeIds
    ? [...candidateEmployeeIds]
    : (
        await prisma.employee.findMany({
          where: { tenant_id: tenantId },
          select: { id: true },
        })
      ).map((e) => e.id);
  if (employeeIds.length === 0) return [];
  const schedules = await prisma.employeeWorkSchedule.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: { in: employeeIds },
    },
    orderBy: [{ employee_id: 'asc' }, { effective_from: 'desc' }],
    select: { employee_id: true, site_id: true, effective_from: true },
  });

  const byEmployee = new Map<
    string,
    Array<{ site_id: string | null; effective_from: Date }>
  >();
  for (const row of schedules) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push({ site_id: row.site_id, effective_from: row.effective_from });
    byEmployee.set(row.employee_id, list);
  }

  const allowed = new Set(authorizedSiteIds);
  const refMs = refDate.getTime();
  return employeeIds.filter((employeeId) => {
    const list = byEmployee.get(employeeId);
    if (!list || list.length === 0) return true;
    // list is ordered effective_from DESC
    const active = list.find((s) => s.effective_from.getTime() <= refMs);
    const effective = active ?? list[list.length - 1];
    return effective.site_id === null || allowed.has(effective.site_id);
  });
}
