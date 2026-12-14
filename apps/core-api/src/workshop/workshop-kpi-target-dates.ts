import { localDateForInstant } from './workshop-kpi-reports.math.js';

type ClockedEntry = {
  employee_id: string;
  started_at: Date;
  ended_at: Date | null;
};

/** Last local day with clocked time in the range per employee (booked hours cut off at range bounds). */
export function lastClockedDatesByEmployee(
  entries: ClockedEntry[],
  rangeStart: Date,
  rangeEnd: Date,
  timezone: string,
): Map<string, string> {
  const last = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.ended_at) continue;
    const start = Math.max(entry.started_at.getTime(), rangeStart.getTime());
    const end = Math.min(entry.ended_at.getTime(), rangeEnd.getTime());
    if (end <= start) continue;
    const date = localDateForInstant(new Date(end - 1), timezone);
    const known = last.get(entry.employee_id);
    if (!known || date > known) last.set(entry.employee_id, date);
  }
  return last;
}

/** Dates an employee has target hours on: all for active ones, up to the last clocked day for inactive ones. */
export function targetDatesFor(
  employee: { is_active: boolean },
  dates: string[],
  lastClocked: string | undefined,
): string[] {
  if (employee.is_active) return dates;
  if (!lastClocked) return [];
  return dates.filter((date) => date <= lastClocked);
}
