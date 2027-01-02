import {
  addMonths,
  addYears,
  compareUtcDates,
  endOfMonthUtc,
  formatYearMonth,
  startOfMonthUtc,
  toYearMonthFromDate,
  type YearMonth,
} from './pickerl-date.util.js';
import {
  ANNUAL_INTERVAL_YEARS,
  ANNUAL_UNRECORDED_OVERDUE_MONTHS,
  intervalYearsAtIndex,
  KFG42_EFFECTIVE_DATE,
  resolvePickerlRuleSet,
  type PickerlRuleSet,
  type PickerlRuleSetId,
} from './pickerl-rule-sets.js';

export type PickerlDueStatus =
  'OK' | 'DUE_SOON' | 'IN_GRACE' | 'OVERDUE' | 'UNKNOWN';

export type PickerlWarning = {
  code: string;
  message: string;
};

export type PickerlInspectionRecordInput = {
  inspected_on: Date | string;
  plaketten_valid_until_year: number;
  plaketten_valid_until_month: number;
};

export type PickerlVehicleInput = {
  first_registration_date?: Date | string | null;
  /** Due every year (AUT-3664): taxi, ambulance, class N, bus, trailer over 3.5 t. */
  pickerl_annual?: boolean;
};

export type PickerlDueResult = {
  due_month: string | null;
  status: PickerlDueStatus;
  /** Last day (YYYY-MM-DD) the sticker is still tolerated, 2027 cap included. */
  latest_valid_until: string | null;
  /** Whole days from `onDate` (UTC day) to `latest_valid_until`; only while DUE_SOON or IN_GRACE. */
  days_remaining: number | null;
  /** `de-hu-au`: a German HU/AU date, not a §57a computation (AUT-4309). */
  rule_id: PickerlRuleSetId | 'de-hu-au';
  warnings: PickerlWarning[];
};

type ResolvedTolerance = PickerlRuleSet['tolerance'] & {
  lateEndCap?: Date;
};

export const AUSTAUSCHPLAKETTE_WARNING_CODE = 'AUSTAUSCHPLAKETTE_NOT_TRACKED';

const KFG42_EFFECTIVE_AT = new Date(`${KFG42_EFFECTIVE_DATE}T00:00:00.000Z`);

const TRANSITION_2027_LATE_END_CAP = endOfMonthUtc({ year: 2027, month: 11 });

const ASSUMED_M1_WARNING: PickerlWarning = {
  code: 'VEHICLE_CLASS_ASSUMED_M1',
  message:
    'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.',
};

const WKO_GUIDANCE_WARNING: PickerlWarning = {
  code: 'WKO_GUIDANCE_NOT_RIS_VERIFIED',
  message:
    'Interval and tolerance tables follow WKO guidance pages; they are not individually cross-checked against RIS §57a in this engine.',
};

const FIRST_REGISTRATION_MISSING_WARNING: PickerlWarning = {
  code: 'FIRST_REGISTRATION_MISSING',
  message:
    'First registration missing and no inspection recorded — due date cannot be calculated.',
};

const NO_INSPECTION_RECORDS_WARNING: PickerlWarning = {
  code: 'NO_INSPECTION_RECORDS',
  message: 'Keine Begutachtung erfasst — bitte letzte Plakette erfassen.',
};

function toDate(value: Date | string): Date {
  if (value instanceof Date) {
    return value;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date: ${value}`);
  }
  return parsed;
}

function sortRecords(
  records: PickerlInspectionRecordInput[],
): PickerlInspectionRecordInput[] {
  return [...records].sort(
    (left, right) =>
      toDate(left.inspected_on).getTime() -
      toDate(right.inspected_on).getTime(),
  );
}

function recordDueMonth(record: PickerlInspectionRecordInput): YearMonth {
  return {
    year: record.plaketten_valid_until_year,
    month: record.plaketten_valid_until_month,
  };
}

function computeDueFromFirstRegistration(
  firstRegistration: Date,
  ruleSet: PickerlRuleSet,
  annual: boolean,
): YearMonth {
  const anchor = toYearMonthFromDate(firstRegistration);
  const years = annual
    ? ANNUAL_INTERVAL_YEARS
    : intervalYearsAtIndex(ruleSet, 0);
  return addYears(anchor, years);
}

function usesTransition2027Tolerance(dueMonth: YearMonth): boolean {
  return dueMonth.year === 2027 && dueMonth.month >= 1 && dueMonth.month <= 10;
}

function resolveTolerance(
  ruleSet: PickerlRuleSet,
  dueMonth: YearMonth,
  warnings: PickerlWarning[],
  annual: boolean,
): ResolvedTolerance {
  // Neither the grace nor the 2027 extension applies to annual vehicles.
  if (annual) {
    return ruleSet.annualTolerance;
  }
  if (usesTransition2027Tolerance(dueMonth)) {
    warnings.push({
      code: 'TRANSITION_2027_TOLERANCE',
      message:
        '2027 transition: legacy −1/+4 tolerance with late end capped at November 2027 (WKO §132 Abs 37 Z 3; WKO-sourced, not RIS-verified in engine).',
    });
    return {
      monthsBefore: 1,
      monthsAfter: 4,
      lateEndCap: TRANSITION_2027_LATE_END_CAP,
    };
  }
  return ruleSet.tolerance;
}

/** True while `onDate` lies inside the tolerance window of `dueMonth` (cap included). */
export function isInsideToleranceWindow(
  onDate: Date,
  dueMonth: YearMonth,
  ruleSet: PickerlRuleSet,
  annual = false,
): boolean {
  const tolerance = resolveTolerance(ruleSet, dueMonth, [], annual);
  const status = computeStatus(onDate, dueMonth, tolerance);
  return status === 'DUE_SOON' || status === 'IN_GRACE';
}

/** End of the tolerance (last tolerated day), capped by the 2027 transition rule. */
function resolveLateEnd(
  dueMonth: YearMonth,
  tolerance: ResolvedTolerance,
): Date {
  const lateEnd = endOfMonthUtc(addMonths(dueMonth, tolerance.monthsAfter));
  if (
    tolerance.lateEndCap &&
    compareUtcDates(lateEnd, tolerance.lateEndCap) > 0
  ) {
    return tolerance.lateEndCap;
  }
  return lateEnd;
}

/** Status of a due month on `onDate` under `ruleSet`, the same decision `computePickerlDue` takes. */
export function pickerlStatusForDueMonth(
  onDate: Date,
  dueMonth: YearMonth,
  ruleSet: PickerlRuleSet,
  annual = false,
): PickerlDueStatus {
  return computeStatus(
    onDate,
    dueMonth,
    resolveTolerance(ruleSet, dueMonth, [], annual),
  );
}

function computeStatus(
  onDate: Date,
  dueMonth: YearMonth,
  tolerance: ResolvedTolerance,
): PickerlDueStatus {
  const earlyStart = startOfMonthUtc(
    addMonths(dueMonth, -tolerance.monthsBefore),
  );
  const lateEnd = resolveLateEnd(dueMonth, tolerance);

  if (compareUtcDates(onDate, earlyStart) < 0) {
    return 'OK';
  }
  if (compareUtcDates(onDate, lateEnd) > 0) {
    return 'OVERDUE';
  }
  // Due month over, tolerance still running: the customer must act before `lateEnd`.
  if (compareUtcDates(onDate, endOfMonthUtc(dueMonth)) > 0) {
    return 'IN_GRACE';
  }
  return 'DUE_SOON';
}

const MS_PER_DAY = 86_400_000;

function utcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function toDateOnly(date: Date): string {
  return date.toISOString().split('T')[0];
}

/**
 * Month an Austauschplakette would carry (§ 132 Abs 37 KFG): two years after the last inspection, at
 * the latest ten years after first registration. Without a record it is the first 4 year plaque.
 */
function entitledAustauschMonth(
  firstRegistration: Date | null,
  latest: PickerlInspectionRecordInput | undefined,
): YearMonth | null {
  const tenthYear = firstRegistration
    ? addYears(toYearMonthFromDate(firstRegistration), 10)
    : null;
  if (!latest) {
    return firstRegistration
      ? addYears(toYearMonthFromDate(firstRegistration), 4)
      : null;
  }
  const twoYears = addYears(
    toYearMonthFromDate(toDate(latest.inspected_on)),
    2,
  );
  return tenthYear && formatYearMonth(tenthYear) < formatYearMonth(twoYears)
    ? tenthYear
    : twoYears;
}

/**
 * The Austauschplakette month, or null when it gains nothing: the plaque was issued under the new
 * rule already, the old one runs at least as long, or the new month is over.
 */
function computeAustauschplaketteMonth(
  firstRegistration: Date | null,
  records: PickerlInspectionRecordInput[],
  onDate: Date,
): YearMonth | null {
  const latest = records[records.length - 1];
  const issuedOn = latest ? toDate(latest.inspected_on) : firstRegistration;
  const month = entitledAustauschMonth(firstRegistration, latest);
  if (!month || !issuedOn || issuedOn >= KFG42_EFFECTIVE_AT) {
    return null;
  }
  const entitled = formatYearMonth(month);
  const isOver = entitled < formatYearMonth(toYearMonthFromDate(onDate));
  const gainsNothing =
    latest !== undefined && entitled <= formatYearMonth(recordDueMonth(latest));
  return isOver || gainsNothing ? null : month;
}

function buildAustauschWarning(
  firstRegistration: Date | null,
  records: PickerlInspectionRecordInput[],
  onDate: Date,
): PickerlWarning | null {
  const month = computeAustauschplaketteMonth(
    firstRegistration,
    records,
    onDate,
  );
  if (!month) {
    return null;
  }
  const austauschMonth = formatYearMonth(month);
  return {
    code: AUSTAUSCHPLAKETTE_WARNING_CODE,
    message: `Austauschplakette punching hint: ${austauschMonth} (WKO §4; WKO-sourced, not RIS-verified; issuance not tracked in ACP).`,
  };
}

function isRecentlyDue(onDate: Date, dueMonth: YearMonth): boolean {
  const earliest = addMonths(
    toYearMonthFromDate(onDate),
    -ANNUAL_UNRECORDED_OVERDUE_MONTHS,
  );
  return compareUtcDates(endOfMonthUtc(dueMonth), endOfMonthUtc(earliest)) >= 0;
}

export function computePickerlDue(
  vehicle: PickerlVehicleInput,
  records: PickerlInspectionRecordInput[],
  onDate: Date,
  ruleSetVersion?: PickerlRuleSetId | null,
): PickerlDueResult {
  const annual = vehicle.pickerl_annual === true;
  const warnings: PickerlWarning[] = annual
    ? [WKO_GUIDANCE_WARNING]
    : [ASSUMED_M1_WARNING, WKO_GUIDANCE_WARNING];

  const ruleSet = resolvePickerlRuleSet(onDate, ruleSetVersion);
  const firstRegistration = vehicle.first_registration_date
    ? toDate(vehicle.first_registration_date)
    : null;
  const orderedRecords = sortRecords(records);
  const latestRecord = orderedRecords[orderedRecords.length - 1];

  if (!annual && onDate >= KFG42_EFFECTIVE_AT) {
    const austausch = buildAustauschWarning(
      firstRegistration,
      orderedRecords,
      onDate,
    );
    if (austausch) {
      warnings.push(austausch);
    }
  }

  // The Erstzulassung is only needed for the first due month; once an
  // inspection exists, its sticker month defines the next due month.
  let dueMonth: YearMonth;
  if (latestRecord) {
    dueMonth = recordDueMonth(latestRecord);
  } else if (firstRegistration) {
    dueMonth = computeDueFromFirstRegistration(
      firstRegistration,
      ruleSet,
      annual,
    );
  } else {
    warnings.push(FIRST_REGISTRATION_MISSING_WARNING);
    return {
      due_month: null,
      status: 'UNKNOWN',
      latest_valid_until: null,
      days_remaining: null,
      rule_id: ruleSet.id,
      warnings,
    };
  }

  const tolerance = resolveTolerance(ruleSet, dueMonth, warnings, annual);
  const status = computeStatus(onDate, dueMonth, tolerance);

  if (
    orderedRecords.length === 0 &&
    status === 'OVERDUE' &&
    !(annual && isRecentlyDue(onDate, dueMonth))
  ) {
    warnings.push(NO_INSPECTION_RECORDS_WARNING);
    return {
      due_month: null,
      status: 'UNKNOWN',
      latest_valid_until: null,
      days_remaining: null,
      rule_id: ruleSet.id,
      warnings,
    };
  }

  const lateEnd = resolveLateEnd(dueMonth, tolerance);
  const running = status === 'DUE_SOON' || status === 'IN_GRACE';
  return {
    due_month: formatYearMonth(dueMonth),
    status,
    latest_valid_until: toDateOnly(lateEnd),
    days_remaining: running
      ? Math.round((utcDayStart(lateEnd) - utcDayStart(onDate)) / MS_PER_DAY)
      : null,
    rule_id: ruleSet.id,
    warnings,
  };
}
