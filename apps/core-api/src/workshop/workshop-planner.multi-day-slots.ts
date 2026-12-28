import { breakMinutes, effectiveHours } from './workshop-planner.hours.js';
import { MAX_SCHEDULE_DAYS } from './workshop-schedule-instant.js';
import {
  bayOccupancies,
  baysByPreference,
  firstGridAlignedSlotStart,
  halfOpenOverlaps,
  openingWindowForDay,
  type FindWorkshopSlotsInput,
  type WorkshopSlotCandidate,
} from './workshop-planner.slots.js';
import { eachLocalDate, parseHhMm } from './workshop-planner.time.js';
import {
  breakWindow,
  workEnd,
  workMinutes,
  type TimeWindow,
} from './workshop-planner.window.js';

/** Longest window the booking API saves; a longer proposal could not be booked. */
const MAX_WINDOW_MS = MAX_SCHEDULE_DAYS * 86_400_000;

type Calendar = Pick<
  FindWorkshopSlotsInput,
  'timeZone' | 'holidays' | 'openingHours'
>;

type OpenDay = {
  date: string;
  opening: TimeWindow;
  pause: TimeWindow | null;
};

/** Working minutes (opening without the break) of the longest day among `dates`; 0 when all are closed. */
export function longestWorkdayMinutes(
  dates: string[],
  calendar: Omit<Calendar, 'timeZone'>,
): number {
  return Math.max(
    0,
    ...dates.map((date) => {
      const hours = effectiveHours(
        date,
        calendar.holidays,
        calendar.openingHours,
      );
      if (hours.isClosed || !hours.openTime || !hours.closeTime) return 0;
      const open = parseHhMm(hours.openTime);
      const close = parseHhMm(hours.closeTime);
      return (
        close.hour * 60 +
        close.minute -
        (open.hour * 60 + open.minute) -
        breakMinutes(hours)
      );
    }),
  );
}

function openDay(date: string, calendar: Calendar): OpenDay | null {
  const opening = openingWindowForDay(
    calendar.timeZone,
    date,
    calendar.holidays,
    calendar.openingHours,
  );
  if (!opening) return null;
  const hours = effectiveHours(date, calendar.holidays, calendar.openingHours);
  return {
    date,
    opening,
    pause: breakWindow(calendar.timeZone, date, hours),
  };
}

/**
 * The end of work that starts at `start` and runs on over the next open days; closed days add no work. Null when
 * the start lies in the break, a day lacks mechanic time for its share, or the days run out.
 */
function multiDayEnd(
  start: Date,
  firstDay: OpenDay,
  days: (OpenDay | null)[],
  input: FindWorkshopSlotsInput,
): Date | null {
  if (!workEnd(start, 1, firstDay.pause)) return null;
  let remaining = input.durationMinutes;
  let from = start;
  for (const day of [firstDay, ...days]) {
    if (!day) continue;
    if (day !== firstDay) from = day.opening.start;
    const available = workMinutes(
      { start: from, end: day.opening.end },
      day.pause,
    );
    const share = Math.min(remaining, available);
    const free = input.mechanicFreeMinutes;
    if (free && (free.get(day.date) ?? 0) < share) return null;
    if (remaining <= available) return workEnd(from, remaining, day.pause);
    remaining -= available;
  }
  return null;
}

/** The first start of the day whose whole window, nights and closed days included, leaves the bay free. */
function firstSlotOfDay(
  day: OpenDay,
  following: (OpenDay | null)[],
  occupancies: TimeWindow[],
  input: FindWorkshopSlotsInput,
  wanted: (startAt: Date) => boolean,
): { startAt: Date; endAt: Date } | null {
  const stepMs = input.slotMinutes * 60_000;
  const earliest = new Date(
    Math.max(input.range.from.getTime(), input.now.getTime()),
  );
  let cursor = firstGridAlignedSlotStart(
    day.opening,
    { start: earliest, end: day.opening.end },
    stepMs,
  );
  for (; cursor < day.opening.end.getTime(); cursor += stepMs) {
    const startAt = new Date(cursor);
    if (!wanted(startAt)) continue;
    const endAt = multiDayEnd(startAt, day, following, input);
    if (
      endAt &&
      endAt <= input.range.to &&
      endAt.getTime() - startAt.getTime() <= MAX_WINDOW_MS &&
      !occupancies.some((busy) =>
        halfOpenOverlaps({ start: startAt, end: endAt }, busy),
      )
    ) {
      return { startAt, endAt };
    }
  }
  return null;
}

/**
 * Proposals for work that is longer than a working day: per bay and open day the first free start that `wanted`
 * accepts. `range` must reach `MAX_SCHEDULE_DAYS` beyond `lastStartDate` so that late starts can finish.
 */
export function findMultiDaySlots(
  input: FindWorkshopSlotsInput,
  lastStartDate: string,
  wanted: (startAt: Date) => boolean = () => true,
): WorkshopSlotCandidate[] {
  if (input.durationMinutes <= 0 || input.slotMinutes <= 0) return [];
  const occupancies = bayOccupancies(input);
  const dates = eachLocalDate(input.range.from, input.range.to, input.timeZone);
  const days = dates.map((date) => openDay(date, input));
  const bays = baysByPreference(input.bays);
  const slots: WorkshopSlotCandidate[] = [];
  days.forEach((day, index) => {
    if (!day || day.date > lastStartDate) return;
    const following = days.slice(index + 1, index + 1 + MAX_SCHEDULE_DAYS);
    for (const bay of bays) {
      const slot = firstSlotOfDay(
        day,
        following,
        occupancies.get(bay.id) ?? [],
        input,
        wanted,
      );
      if (slot) slots.push({ bayId: bay.id, ...slot });
    }
  });
  // Stable: slots with the same start keep the bay preference order.
  return slots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}
