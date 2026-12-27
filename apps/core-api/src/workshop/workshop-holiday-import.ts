import { WorkshopHolidaySource } from '@prisma/client';
import type { PublicHolidayDay } from './openholidays.client.js';

export type ExistingHoliday = {
  id: string;
  observed_on: Date;
  repeats_annually: boolean;
  source: WorkshopHolidaySource;
};

export type HolidayImportPlan = {
  create: PublicHolidayDay[];
  refresh: { id: string; day: PublicHolidayDay }[];
  removeIds: string[];
  skipped: number;
};

const isoDay = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * AUT-3436: what an import changes. Only days from `today` on are touched.
 * Imported days of a fetched year that the chosen country and region do not
 * have are removed; own entries stay, and deleted imported days stay deleted.
 */
export function planHolidayImport(input: {
  days: PublicHolidayDay[];
  existing: ExistingHoliday[];
  dismissedDates: string[];
  today: string;
  isOwnDay: (observedOn: string) => boolean;
}): HolidayImportPlan {
  const byDate = new Map(input.days.map((day) => [day.observedOn, day]));
  const fetchedYears = new Set(
    input.days.map((day) => day.observedOn.slice(0, 4)),
  );
  const rowsByDate = new Map(
    input.existing.map((row) => [isoDay(row.observed_on), row]),
  );
  const dismissed = new Set(input.dismissedDates);
  const plan: HolidayImportPlan = {
    create: [],
    refresh: [],
    removeIds: [],
    skipped: 0,
  };

  // The vendor can repeat a date: the map keeps one day per date.
  for (const day of byDate.values()) {
    if (day.observedOn < input.today) continue;
    const current = rowsByDate.get(day.observedOn);
    if (input.isOwnDay(day.observedOn)) {
      plan.skipped += 1;
    } else if (current) {
      plan.refresh.push({ id: current.id, day });
    } else if (dismissed.has(day.observedOn)) {
      plan.skipped += 1;
    } else {
      plan.create.push(day);
    }
  }

  // A year without any fetched day is a vendor gap, not "no holidays".
  plan.removeIds = input.existing
    .filter((row) => {
      const date = isoDay(row.observed_on);
      return (
        row.source === WorkshopHolidaySource.IMPORTED &&
        !row.repeats_annually &&
        date >= input.today &&
        fetchedYears.has(date.slice(0, 4)) &&
        !byDate.has(date)
      );
    })
    .map((row) => row.id);

  return plan;
}

/** An imported day whose date or repetition was edited is no longer the imported one. */
export function isMovedImport(
  before: ExistingHoliday,
  after: { observed_on: Date; repeats_annually: boolean },
): boolean {
  return (
    before.source === WorkshopHolidaySource.IMPORTED &&
    (isoDay(after.observed_on) !== isoDay(before.observed_on) ||
      after.repeats_annually !== before.repeats_annually)
  );
}
