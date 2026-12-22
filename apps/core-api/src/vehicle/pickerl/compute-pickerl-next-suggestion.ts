import {
  addYears,
  toYearMonthFromDate,
  type YearMonth,
} from './pickerl-date.util.js';
import { isInsideToleranceWindow } from './compute-pickerl-due.js';
import {
  ANNUAL_INTERVAL_YEARS,
  intervalYearsAtIndex,
  resolvePickerlRuleSet,
  type PickerlRuleSet,
  type PickerlRuleSetId,
} from './pickerl-rule-sets.js';

export type PickerlSuggestionReason =
  | 'TOLERANCE_MONTH_KEPT'
  | 'ANNUAL_BY_VEHICLE_AGE'
  | 'ANNUAL_VEHICLE'
  | 'INTERVAL_FROM_INSPECTION';

export type PickerlNextSuggestion = {
  /** Inspection date (YYYY-MM-DD, UTC) the suggestion was computed for. */
  inspected_on: string;
  year: number;
  month: number;
  reason: PickerlSuggestionReason;
  interval_years: number;
  /** Vehicle age from which the annual interval applies (ANNUAL_BY_VEHICLE_AGE). */
  annual_from_age_years: number | null;
};

export type PickerlSuggestionRecord = {
  plaketten_valid_until_year: number;
  plaketten_valid_until_month: number;
};

function toUtcDay(date: Date): string {
  return date.toISOString().split('T')[0] ?? '';
}

function wholeMonthsBetween(from: Date, to: Date): number {
  return Math.max(
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
      (to.getUTCMonth() - from.getUTCMonth()),
    0,
  );
}

function cumulativeBoundaries(ruleSet: PickerlRuleSet): number[] {
  const boundaries: number[] = [];
  let sum = 0;
  for (const interval of ruleSet.intervalYears.slice(0, -1)) {
    sum += interval;
    boundaries.push(sum);
  }
  return boundaries;
}

/**
 * Index of the interval that follows the inspection being recorded. Age is
 * counted in months and a boundary counts as reached once the early tolerance
 * window before it has started.
 */
function nextIntervalIndex(
  ruleSet: PickerlRuleSet,
  recordCount: number,
  vehicleAgeMonths: number,
): number {
  const boundariesReached = cumulativeBoundaries(ruleSet).filter(
    (boundary) =>
      boundary * 12 - ruleSet.tolerance.monthsBefore <= vehicleAgeMonths,
  ).length;
  // The inspection being recorded always completes at least one interval.
  return Math.max(recordCount + 1, boundariesReached);
}

/**
 * Suggested plaque month for an inspection on `inspectedOn`: the interval comes
 * from the rule set (3-2-1 / 4-2-2-2-1) and the vehicle age; an inspection
 * inside the tolerance window keeps the month of the previous plaque.
 */
export function computePickerlNextSuggestion(
  firstRegistration: Date | null,
  records: PickerlSuggestionRecord[],
  inspectedOn: Date,
  ruleSetVersion?: PickerlRuleSetId | null,
  annual = false,
): PickerlNextSuggestion | null {
  if (!firstRegistration) {
    return null;
  }
  const ruleSet = resolvePickerlRuleSet(inspectedOn, ruleSetVersion);
  const ageMonths = wholeMonthsBetween(firstRegistration, inspectedOn);
  const index = nextIntervalIndex(ruleSet, records.length, ageMonths);
  const intervalYears = annual
    ? ANNUAL_INTERVAL_YEARS
    : intervalYearsAtIndex(ruleSet, index);
  const annualByAge = !annual && index >= ruleSet.intervalYears.length - 1;
  const latest = records[records.length - 1];
  const previousDue: YearMonth = latest
    ? {
        year: latest.plaketten_valid_until_year,
        month: latest.plaketten_valid_until_month,
      }
    : addYears(
        toYearMonthFromDate(firstRegistration),
        annual ? ANNUAL_INTERVAL_YEARS : intervalYearsAtIndex(ruleSet, 0),
      );

  const base = {
    inspected_on: toUtcDay(inspectedOn),
    interval_years: intervalYears,
  };
  if (isInsideToleranceWindow(inspectedOn, previousDue, ruleSet, annual)) {
    return {
      ...base,
      ...addYears(previousDue, intervalYears),
      reason: 'TOLERANCE_MONTH_KEPT',
      annual_from_age_years: null,
    };
  }
  return {
    ...base,
    ...addYears(toYearMonthFromDate(inspectedOn), intervalYears),
    reason: annual
      ? 'ANNUAL_VEHICLE'
      : annualByAge
        ? 'ANNUAL_BY_VEHICLE_AGE'
        : 'INTERVAL_FROM_INSPECTION',
    annual_from_age_years: annualByAge
      ? (cumulativeBoundaries(ruleSet).at(-1) ?? null)
      : null,
  };
}
