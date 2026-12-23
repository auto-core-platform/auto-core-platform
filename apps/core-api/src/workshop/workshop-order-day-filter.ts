import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { localMidnightUtc } from '../tyre-storage/tyre-prepare-list.read.js';
import { parseLocalDate } from './workshop-planner.time.js';

/** Start (inclusive) and end (exclusive) instant of one site day. */
export type WorkshopDayWindow = { gte: Date; lt: Date };

function nextCalendarDay(isoDate: string): string {
  const { year, month, day } = parseLocalDate(isoDate);
  return new Date(Date.UTC(year, month - 1, day + 1))
    .toISOString()
    .slice(0, 10);
}

/** AUT-2872: the day `workshopDay` (`YYYY-MM-DD`) in the time zone of the site; undefined without the filter. */
export async function resolveWorkshopDayWindow(
  db: { site: Pick<Prisma.TransactionClient['site'], 'findMany'> },
  tenantId: string,
  siteId: string,
  workshopDay: string | undefined,
): Promise<WorkshopDayWindow | undefined> {
  if (!workshopDay) return undefined;
  const [site] = await db.site.findMany({
    where: { id: siteId, tenant_id: tenantId },
    select: { timezone: true },
    take: 1,
  });
  return {
    gte: localMidnightUtc(site.timezone, workshopDay),
    lt: localMidnightUtc(site.timezone, nextCalendarDay(workshopDay)),
  };
}

/**
 * The cars of one day: orders with an appointment on it, plus orders taken in that day without one (walk-ins).
 * A `SCHEDULED` order without a date is booked but not taken in.
 */
export function workshopDayWhere(
  window: WorkshopDayWindow,
): Prisma.WorkshopOrderWhereInput {
  return {
    OR: [
      { scheduled_start_at: window },
      {
        scheduled_start_at: null,
        status: { not: WorkshopOrderStatus.SCHEDULED },
        createdAt: window,
      },
    ],
  };
}
