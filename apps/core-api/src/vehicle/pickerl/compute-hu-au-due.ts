import type { PickerlDueResult } from './compute-pickerl-due.js';
import {
  addMonths,
  endOfMonthUtc,
  formatYearMonth,
  toYearMonthFromDate,
} from './pickerl-date.util.js';

/** `rule_id` of a German HU/AU due date; tells clients to word it as HU/AU, not §57a. */
export const HU_AU_RULE_ID = 'de-hu-au';

/** Months before the due month from which a HU/AU date counts as due soon. */
export const HU_AU_DUE_SOON_MONTHS = 1;

const MS_PER_DAY = 86_400_000;

/**
 * AUT-4309: the German HU/AU state. The entered due date is used as it is: no interval, no
 * tolerance and no next date is calculated. The sticker is month-precise, so the date counts until
 * the end of its month.
 */
export function computeHuAuDue(
  dueDate: Date | string | null | undefined,
  onDate: Date,
): PickerlDueResult {
  const base = { rule_id: HU_AU_RULE_ID, warnings: [] } as const;
  if (!dueDate) {
    return {
      ...base,
      warnings: [],
      due_month: null,
      status: 'UNKNOWN',
      latest_valid_until: null,
      days_remaining: null,
    };
  }
  const dueMonth = toYearMonthFromDate(new Date(dueDate));
  const due = formatYearMonth(dueMonth);
  const current = formatYearMonth(toYearMonthFromDate(onDate));
  const soonUntil = formatYearMonth(
    addMonths(toYearMonthFromDate(onDate), HU_AU_DUE_SOON_MONTHS),
  );
  const status =
    due < current ? 'OVERDUE' : due <= soonUntil ? 'DUE_SOON' : 'OK';
  const lastDay = endOfMonthUtc(dueMonth);
  return {
    ...base,
    warnings: [],
    due_month: due,
    status,
    latest_valid_until: lastDay.toISOString().slice(0, 10),
    days_remaining:
      status === 'DUE_SOON'
        ? Math.floor(
            (lastDay.getTime() -
              Date.UTC(
                onDate.getUTCFullYear(),
                onDate.getUTCMonth(),
                onDate.getUTCDate(),
              )) /
              MS_PER_DAY,
          )
        : null,
  };
}
