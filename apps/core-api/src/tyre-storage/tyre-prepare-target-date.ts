import { UnprocessableEntityException } from '@nestjs/common';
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
