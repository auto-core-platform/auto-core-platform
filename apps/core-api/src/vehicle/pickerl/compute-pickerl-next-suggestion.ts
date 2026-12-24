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
  | 'CAPPED_AT_TENTH_YEAR'
  | 'INTERVAL_FROM_INSPECTION';

export type PickerlNextSuggestion = {
  /** Inspection date (YYYY-MM-DD, UTC) the suggestion was computed for. */
  inspected_on: string;
  year: number;
  month: number;
  reason: PickerlSuggestionReason;
  interval_years: number;
  /** Vehicle age from which the annual interval applies (ANNUAL_BY_VEHICLE_AGE, CAPPED_AT_TENTH_YEAR). */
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

type NextInterval = {
  years: number;
  /** Set when the vehicle age decides about the annual interval. */
  annualFromAgeYears: number | null;
  /** Latest month the new plaque may carry; null without such a limit. */
  latestMonth: YearMonth | null;
};

/** Interval counted from the number of recorded inspections and the vehicle age (3-2-1). */
function seriesInterval(
  ruleSet: PickerlRuleSet,
  recordCount: number,
  ageMonths: number,
): NextInterval {
  const index = nextIntervalIndex(ruleSet, recordCount, ageMonths);
  const annualByAge = index >= ruleSet.intervalYears.length - 1;
  return {
    years: intervalYearsAtIndex(ruleSet, index),
    annualFromAgeYears: annualByAge
      ? (cumulativeBoundaries(ruleSet).at(-1) ?? null)
      : null,
    latestMonth: null,
  };
}

function resolveNextInterval(
  ruleSet: PickerlRuleSet,
  recordCount: number,
  firstRegistration: Date,
  inspectedOn: Date,
  previousDue: YearMonth,
  annual: boolean,
): NextInterval {
  if (annual) {
    return {
      years: ANNUAL_INTERVAL_YEARS,
      annualFromAgeYears: null,
      latestMonth: null,
    };
  }
  const ageMonths = wholeMonthsBetween(firstRegistration, inspectedOn);
  const rule = ruleSet.afterInspection;
  if (!rule) {
    return seriesInterval(ruleSet, recordCount, ageMonths);
  }
  const lastMonth = addYears(
    toYearMonthFromDate(firstRegistration),
    rule.annualFromAgeYears,
  );
  // Just before that age it is yearly only if the old plaque already runs to the last month.
  const annualAgeMonths = rule.annualFromAgeYears * 12;
  const renewsLastPlaque =
    ageMonths >= annualAgeMonths - ruleSet.tolerance.monthsBefore &&
    !isLaterMonth(lastMonth, previousDue);
  if (ageMonths >= annualAgeMonths || renewsLastPlaque) {
    return {
      years: ANNUAL_INTERVAL_YEARS,
      annualFromAgeYears: rule.annualFromAgeYears,
      latestMonth: null,
    };
  }
  return {
    years: rule.intervalYears,
    annualFromAgeYears: null,
    latestMonth: lastMonth,
  };
}

function isLaterMonth(month: YearMonth, than: YearMonth): boolean {
  return month.year * 12 + month.month > than.year * 12 + than.month;
}

function reasonFor(
  interval: NextInterval,
  keepsMonth: boolean,
  annual: boolean,
): PickerlSuggestionReason {
  if (keepsMonth) return 'TOLERANCE_MONTH_KEPT';
  if (annual) return 'ANNUAL_VEHICLE';
  return interval.annualFromAgeYears === null
    ? 'INTERVAL_FROM_INSPECTION'
    : 'ANNUAL_BY_VEHICLE_AGE';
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

  const interval = resolveNextInterval(
    ruleSet,
    records.length,
    firstRegistration,
    inspectedOn,
    previousDue,
    annual,
  );
  const keepsMonth = isInsideToleranceWindow(
    inspectedOn,
    previousDue,
    ruleSet,
    annual,
  );
  const next = addYears(
    keepsMonth ? previousDue : toYearMonthFromDate(inspectedOn),
    interval.years,
  );
  const base = {
    inspected_on: toUtcDay(inspectedOn),
    interval_years: interval.years,
  };
  if (interval.latestMonth && isLaterMonth(next, interval.latestMonth)) {
    return {
      ...base,
      ...interval.latestMonth,
      reason: 'CAPPED_AT_TENTH_YEAR',
      annual_from_age_years:
        ruleSet.afterInspection?.annualFromAgeYears ?? null,
    };
  }
  return {
    ...base,
    ...next,
    reason: reasonFor(interval, keepsMonth, annual),
    annual_from_age_years: keepsMonth ? null : interval.annualFromAgeYears,
  };
}
