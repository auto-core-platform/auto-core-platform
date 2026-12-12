import {
  addWorkingDays,
  type WorkingDayCalendar,
} from '../../../common/calendar/working-days.js';
import { formatLocalDate } from '../../../workshop/workshop-planner.time.js';

/** The two days a picking list is offered for: today and the next working day (null when none is found). */
export type PickingDates = { today: string; next: string | null };

/**
 * Today in the site's time zone and the next working day after it. The next working day skips closed weekdays
 * and closed holidays, so a Friday before a closed Monday gives Tuesday.
 */
export function resolvePickingDates(input: {
  now: Date;
  timeZone: string;
  calendar: WorkingDayCalendar;
}): PickingDates {
  const today = formatLocalDate(input.now, input.timeZone);
  return { today, next: addWorkingDays(today, 1, input.calendar) };
}
