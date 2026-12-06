import {
  addMonths,
  addYears,
  compareUtcDates,
  endOfMonthUtc,
  startOfMonthUtc,
  toYearMonthFromDate,
  type YearMonth,
} from './pickerl-date.util.js';
import {
  intervalYearsAtIndex,
  resolvePickerlRuleSet,
  type PickerlRuleSet,
  type PickerlRuleSetId,
} from './pickerl-rule-sets.js';

export type PickerlSuggestionReason =
  'TOLERANCE_MONTH_KEPT' | 'ANNUAL_BY_VEHICLE_AGE' | 'INTERVAL_FROM_INSPECTION';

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

function fullYearsBetween(from: Date, to: Date): number {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  const monthDelta = to.getUTCMonth() - from.getUTCMonth();
  if (
    monthDelta < 0 ||
    (monthDelta === 0 && to.getUTCDate() < from.getUTCDate())
  ) {
    years -= 1;
  }
  return Math.max(years, 0);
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

/** Index of the interval that follows the inspection being recorded. */
function nextIntervalIndex(
  ruleSet: PickerlRuleSet,
  recordCount: number,
  vehicleAgeYears: number,
): number {
  const boundariesReached = cumulativeBoundaries(ruleSet).filter(
    (boundary) => boundary <= vehicleAgeYears,
  ).length;
  return recordCount > 0
    ? Math.max(recordCount + 1, boundariesReached)
    : boundariesReached;
}

function isWithinTolerance(
  inspectedOn: Date,
  previousDue: YearMonth,
  ruleSet: PickerlRuleSet,
): boolean {
  const transition2027 =
    previousDue.year === 2027 &&
    previousDue.month >= 1 &&
    previousDue.month <= 10;
  const before = transition2027 ? 1 : ruleSet.tolerance.monthsBefore;
  const after = transition2027 ? 4 : ruleSet.tolerance.monthsAfter;
  const earliest = startOfMonthUtc(addMonths(previousDue, -before));
  const latest = endOfMonthUtc(addMonths(previousDue, after));
  return (
    compareUtcDates(inspectedOn, earliest) >= 0 &&
    compareUtcDates(inspectedOn, latest) <= 0
  );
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
): PickerlNextSuggestion | null {
  if (!firstRegistration) {
    return null;
  }
  const ruleSet = resolvePickerlRuleSet(inspectedOn, ruleSetVersion);
  const ageYears = fullYearsBetween(firstRegistration, inspectedOn);
  const index = nextIntervalIndex(ruleSet, records.length, ageYears);
  const intervalYears = intervalYearsAtIndex(ruleSet, index);
  const isAnnual = index >= ruleSet.intervalYears.length - 1;
  const latest = records[records.length - 1];
  const previousDue: YearMonth = latest
    ? {
        year: latest.plaketten_valid_until_year,
        month: latest.plaketten_valid_until_month,
      }
    : addYears(
        toYearMonthFromDate(firstRegistration),
        intervalYearsAtIndex(ruleSet, 0),
      );

  const base = {
    inspected_on: toUtcDay(inspectedOn),
    interval_years: intervalYears,
  };
  if (isWithinTolerance(inspectedOn, previousDue, ruleSet)) {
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
    reason: isAnnual ? 'ANNUAL_BY_VEHICLE_AGE' : 'INTERVAL_FROM_INSPECTION',
    annual_from_age_years: isAnnual
      ? (cumulativeBoundaries(ruleSet).at(-1) ?? null)
      : null,
  };
}
