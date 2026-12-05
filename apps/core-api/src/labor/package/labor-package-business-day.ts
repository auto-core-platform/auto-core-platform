import { formatLocalDate } from '../../workshop/workshop-planner.time.js';

export const DEFAULT_SITE_TIME_ZONE = 'Europe/Vienna';

/**
 * The one reference date for package version selection: the calendar day of
 * `now` in the site's time zone, as a UTC-midnight Date (version windows are
 * stored as plain dates).
 */
export function businessDayInTimeZone(now: Date, timeZone: string): Date {
  return new Date(`${formatLocalDate(now, timeZone)}T00:00:00.000Z`);
}

type SiteTimeZoneReader = {
  site: {
    findFirst(args: {
      where: { id: string; tenant_id: string };
      select: { timezone: true };
    }): Promise<{ timezone: string } | null>;
  };
};

export async function siteBusinessDay(
  client: SiteTimeZoneReader,
  tenantId: string,
  siteId: string,
  now: Date = new Date(),
): Promise<Date> {
  const site = await client.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { timezone: true },
  });
  return businessDayInTimeZone(now, site?.timezone ?? DEFAULT_SITE_TIME_ZONE);
}
