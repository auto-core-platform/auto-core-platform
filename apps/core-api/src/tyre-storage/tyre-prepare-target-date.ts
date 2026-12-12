import { UnprocessableEntityException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  addWorkingDays,
  type WorkingDayCalendar,
} from '../common/calendar/working-days.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';

/**
 * Target day ("Morgen vorbereiten") = `leadWorkingDays` working days after
 * today in the site's time zone. Throws 422 when none is found within 60 days.
 */
export function resolvePrepareTargetDate(input: {
  now: Date;
  timezone: string;
  leadWorkingDays: number;
  calendar: WorkingDayCalendar;
}): string {
  const today = formatLocalDate(input.now, input.timezone);
  const target = addWorkingDays(today, input.leadWorkingDays, input.calendar);
  if (target === null) {
    throw new UnprocessableEntityException({
      code: 'TYRE_PREPARE_NO_WORKING_DAY',
    });
  }
  return target;
}

/** The site's opening hours and holidays: what decides which days count as working days. */
export async function loadSiteCalendar(
  prisma: Pick<PrismaService, 'workshopOpeningHour' | 'workshopHoliday'>,
  tenantId: string,
  siteId: string,
): Promise<WorkingDayCalendar> {
  const [openingHours, holidays] = await Promise.all([
    prisma.workshopOpeningHour.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      select: { weekday: true, is_closed: true },
    }),
    prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      select: { observed_on: true, repeats_annually: true, is_closed: true },
    }),
  ]);
  return { openingHours, holidays };
}
