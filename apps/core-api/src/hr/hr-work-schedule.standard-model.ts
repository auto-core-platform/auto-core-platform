import type { ScheduleDayInput } from './hr-work-schedule.types.js';

const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

const FULL_TIME_LONG_DAY = {
  is_working: true,
  start_time: '08:00',
  end_time: '17:00',
  break_minutes: 30,
};
const FULL_TIME_SHORT_DAY = {
  is_working: true,
  start_time: '08:00',
  end_time: '12:30',
  break_minutes: 0,
};

/** Standard full-time model: Mon-Thu 8 h net, Fri 4.5 h = 38.5 h/week. */
export function standardFullTimeScheduleDays(): ScheduleDayInput[] {
  return ALL_WEEKDAYS.map((weekday) => {
    if (weekday <= 4) return { weekday, ...FULL_TIME_LONG_DAY };
    if (weekday === 5) return { weekday, ...FULL_TIME_SHORT_DAY };
    return {
      weekday,
      is_working: false,
      start_time: null,
      end_time: null,
      break_minutes: 0,
    };
  });
}
