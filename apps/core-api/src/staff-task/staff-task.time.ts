/** Day (`YYYY-MM-DD`) and wall-clock time (`HH:MM`) of an instant in a time zone. */
export type SiteClock = { day: string; time: string };

export function siteClock(timeZone: string, instant: Date): SiteClock {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    day: `${value('year')}-${value('month')}-${value('day')}`,
    time: `${value('hour')}:${value('minute')}`,
  };
}

export type DueBucket = 'OVERDUE' | 'TODAY' | 'LATER';

/** A task without a time is due for the whole day; with a time it is overdue once the time has passed. */
export function dueBucket(
  due: { day: string; time: string | null },
  now: SiteClock,
): DueBucket {
  if (due.day < now.day) return 'OVERDUE';
  if (due.day > now.day) return 'LATER';
  return due.time !== null && due.time < now.time ? 'OVERDUE' : 'TODAY';
}

export const MAX_DUE_DAYS_AHEAD = 366;

/** A due day is a real calendar day from today (at the site) up to about a year ahead. */
export function isPlausibleDueDay(day: string, today: string): boolean {
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== day ||
    day < today
  ) {
    return false;
  }
  const last = new Date(`${today}T00:00:00.000Z`);
  last.setUTCDate(last.getUTCDate() + MAX_DUE_DAYS_AHEAD);
  return day <= last.toISOString().slice(0, 10);
}

export const toDayString = (date: Date): string =>
  date.toISOString().slice(0, 10);

export const fromDayString = (day: string): Date =>
  new Date(`${day}T00:00:00.000Z`);
