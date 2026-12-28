import type { PrismaService } from '../prisma/prisma.service.js';
import { effectiveHours } from './workshop-planner.hours.js';
import { formatLocalDate } from './workshop-planner.time.js';
import type { WorkshopSettingsService } from './workshop-settings.service.js';

/** Same day rule and opening hours as the capacity grid (tenant- and site-scoped). */
export async function loadBoardWeek(
  prisma: PrismaService,
  settingsService: WorkshopSettingsService,
  tenantId: string,
  siteId: string,
) {
  const [settings, holidays] = await Promise.all([
    settingsService.getSettingsForSite(tenantId, siteId),
    prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    }),
  ]);
  return {
    timezone: settings.timezone,
    today: formatLocalDate(new Date(), settings.timezone),
    hoursFor: (date: string) =>
      effectiveHours(date, holidays, settings.openingHours),
  };
}
