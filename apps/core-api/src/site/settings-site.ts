import type { Prisma } from '@prisma/client';

/** The marked default first; the oldest active site when the mark is on an inactive one or missing. */
const DEFAULT_SITE_ORDER: Prisma.SiteOrderByWithRelationInput[] = [
  { is_default: 'desc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];

const WITH_OPENING_HOURS = {
  openingHours: { orderBy: { weekday: 'asc' } },
} satisfies Prisma.SiteInclude;

export type SettingsSiteClient = {
  site: Pick<Prisma.SiteDelegate, 'findFirst'>;
  employeeWorkSchedule: Pick<Prisma.EmployeeWorkScheduleDelegate, 'findFirst'>;
};

export type SettingsSitePreference = {
  /** The site of the employee's work schedule in force today wins. */
  employeeId?: string;
  /** The user's active site, used when the employee has none. */
  siteId?: string | null;
};

async function findEmployeeSiteId(
  client: SettingsSiteClient,
  tenantId: string,
  employeeId: string,
): Promise<string | null> {
  const schedule = await client.employeeWorkSchedule.findFirst({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      effective_from: { lte: new Date() },
    },
    orderBy: { effective_from: 'desc' },
    select: { site_id: true },
  });
  return schedule?.site_id ?? null;
}

/**
 * The site whose settings apply (AUT-4345): the employee's, else the user's,
 * else the tenant's default site. Read-only; null when the tenant has no
 * active site.
 */
export async function findSettingsSite(
  client: SettingsSiteClient,
  tenantId: string,
  preference: SettingsSitePreference = {},
) {
  const employeeSiteId = preference.employeeId
    ? await findEmployeeSiteId(client, tenantId, preference.employeeId)
    : null;
  for (const id of [employeeSiteId, preference.siteId]) {
    if (!id) continue;
    const site = await client.site.findFirst({
      where: { id, tenant_id: tenantId, is_active: true },
      include: WITH_OPENING_HOURS,
    });
    if (site) return site;
  }
  return client.site.findFirst({
    where: { tenant_id: tenantId, is_active: true },
    orderBy: DEFAULT_SITE_ORDER,
    include: WITH_OPENING_HOURS,
  });
}
