import type { PlannerMechanicDayDto } from './dto/workshop-planner.dto.js';
import type { WorkshopCapacityService } from './workshop-capacity.service.js';
import { eachLocalDate, isoMondayOnOrBefore } from './workshop-planner.time.js';
import type { PlannerRange } from './workshop-planner.window.js';

/**
 * Free minutes and order count per mechanic and local date of the range, read from the capacity grid of the active
 * site, so planner and capacity can never disagree (AUT-4144).
 */
export async function loadPlannerMechanicDays(
  capacity: Pick<WorkshopCapacityService, 'getCapacityWeek'>,
  range: PlannerRange,
  timeZone: string,
): Promise<PlannerMechanicDayDto[]> {
  const dates = new Set(eachLocalDate(range.from, range.to, timeZone));
  // One date of each week: the grid snaps it to its Monday, and it lies within the allowed range.
  const weekStarts = [
    ...new Map(
      [...dates].map((date) => [isoMondayOnOrBefore(date), date]),
    ).values(),
  ];
  const weeks = await Promise.all(
    weekStarts.map((weekStart) => capacity.getCapacityWeek({ weekStart })),
  );
  return weeks.flatMap((week) =>
    week.mechanics.flatMap((mechanic) =>
      mechanic.days
        .filter((day) => dates.has(day.date))
        .map((day) => ({
          mechanicId: mechanic.id,
          date: day.date,
          freeMinutes: Math.round(day.freeHours * 60),
          orderCount: day.orders.length,
        })),
    ),
  );
}
