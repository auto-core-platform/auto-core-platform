import type { Prisma } from '@prisma/client';
import {
  compareUtcDates,
  endOfMonthUtc,
  type YearMonth,
} from './pickerl-date.util.js';
import { pickerlStatusForDueMonth } from './compute-pickerl-due.js';
import {
  ANNUAL_UNRECORDED_OVERDUE_MONTHS,
  resolvePickerlRuleSet,
  type PickerlRuleSetId,
} from './pickerl-rule-sets.js';
import { HU_AU_DUE_SOON_MONTHS } from './compute-hu-au-due.js';

/**
 * AUT-1820: the Pickerl due list ranks in the database. A vehicle's final status depends on "today",
 * so the persisted due month index (`pickerl_due_idx_*`, kept by DB triggers) is split into status
 * intervals for the given day, and the list is read bucket by bucket in the list order
 * OVERDUE, IN_GRACE, DUE_SOON, OK, UNKNOWN with a due month, UNKNOWN without one.
 */
export type PickerlDueBucketId =
  'OVERDUE' | 'IN_GRACE' | 'DUE_SOON' | 'OK' | 'UNKNOWN_DUE' | 'UNKNOWN_NULL';

export interface PickerlDueBucket {
  id: PickerlDueBucketId;
  where: Prisma.VehicleWhereInput;
  /** Column the rows are listed by, then id; null lists by id only. */
  orderColumn: DueColumn | null;
}

export interface PickerlDueBucketFilter {
  today: Date;
  /** Window end (last millisecond of today + window days); null without a window. */
  windowEndDate: Date | null;
  status?: string;
  /** Leaves out UNKNOWN rows when no status is set: they are a data-maintenance task (AUT-1811). */
  excludeUnknown?: boolean;
  contacted?: 'yes' | 'no' | 'older_than' | 'no_answer' | 'declined';
  contactedDays?: number;
  /** Search clause over all customer vehicles (AUT-1804). */
  search?: Prisma.VehicleWhereInput | null;
  /** Due months ('YYYY-MM') that carry contact logs of the tenant; only read with `contacted`. */
  contactedDueMonths?: readonly string[];
  /**
   * Vehicle/due month pairs whose latest contact carries the asked outcome (`no_answer`, `declined`);
   * only read with those filters.
   */
  contactedOutcomeMatches?: readonly PickerlOutcomeMatch[];
  /** Only vehicles whose latest contact has a follow-up day up to today (AUT-1813). */
  followUpDue?: boolean;
  /** Vehicle/due month pairs of those latest contacts; only read with `followUpDue`. */
  followUpDueMatches?: readonly PickerlOutcomeMatch[];
  /** Phone consent filter: only vehicles of customers with (`yes`) or without (`no`) consent. */
  phoneConsent?: 'yes' | 'no';
  /** Vehicles whose site may call the keeper; only read with `phoneConsent`. */
  phoneConsentVehicleIds?: readonly string[];
  /** Lists the German HU/AU dates instead of the §57a due months (AUT-4309). */
  huAu?: boolean;
  /** Hides of the tenant; hidden vehicles are left out, or the only ones listed with `onlyHidden`. */
  hiddenVehicles?: readonly PickerlHiddenMatch[];
  onlyHidden?: boolean;
}

/** A hide counts while the vehicle still has the due month and keeper it was hidden with (AUT-1810). */
export interface PickerlHiddenMatch {
  vehicleId: string;
  dueMonth: string | null;
  customerId: string | null;
}

export interface PickerlOutcomeMatch {
  vehicleId: string;
  dueMonth: string | null;
}

type DueColumn =
  'pickerl_due_idx_legacy' | 'pickerl_due_idx_kfg42' | 'hu_au_due_idx';

/** One persisted due column per rule set; a new rule set without a column does not compile. */
const DUE_COLUMN_BY_RULE_SET: Record<
  PickerlRuleSetId,
  Exclude<DueColumn, 'hu_au_due_idx'>
> = {
  'm1-legacy-pre-2027': 'pickerl_due_idx_legacy',
  'm1-kfg42-from-2027-05-19': 'pickerl_due_idx_kfg42',
};

const DEFAULT_CONTACTED_DAYS = 14;
const SCAN_MONTHS = 14;

interface Interval {
  gte?: number;
  lte?: number;
}
type RawStatus = 'OVERDUE' | 'IN_GRACE' | 'DUE_SOON' | 'OK';

export function pickerlDueColumn(
  today: Date,
): Exclude<DueColumn, 'hu_au_due_idx'> {
  return DUE_COLUMN_BY_RULE_SET[resolvePickerlRuleSet(today).id];
}

export function monthIndex({ year, month }: YearMonth): number {
  return year * 12 + month - 1;
}

export function parseDueMonthIndex(dueMonth: string): number {
  const [year, month] = dueMonth.split('-').map(Number);
  return monthIndex({ year, month });
}

function fromIndex(idx: number): YearMonth {
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/**
 * Due month index intervals per raw status on `today`. Months before the scanned span are OVERDUE and
 * months after it are OK; inside, the real tolerance rules (incl. the 2027 transition) decide.
 */
function rawStatusIntervals(
  today: Date,
  annual: boolean,
): Record<RawStatus, Interval[]> {
  const ruleSet = resolvePickerlRuleSet(today);
  const todayIdx = monthIndex({
    year: today.getUTCFullYear(),
    month: today.getUTCMonth() + 1,
  });
  const first = todayIdx - SCAN_MONTHS;
  const last = todayIdx + SCAN_MONTHS;
  const result: Record<RawStatus, Interval[]> = {
    OVERDUE: [{ lte: first - 1 }],
    IN_GRACE: [],
    DUE_SOON: [],
    OK: [{ gte: last + 1 }],
  };
  let runStart = first;
  let runStatus = pickerlStatusForDueMonth(
    today,
    fromIndex(first),
    ruleSet,
    annual,
  ) as RawStatus;
  for (let idx = first + 1; idx <= last + 1; idx += 1) {
    const status =
      idx > last
        ? null
        : (pickerlStatusForDueMonth(
            today,
            fromIndex(idx),
            ruleSet,
            annual,
          ) as RawStatus);
    if (status !== runStatus) {
      result[runStatus].push({ gte: runStart, lte: idx - 1 });
      runStart = idx;
      runStatus = status as RawStatus;
    }
  }
  return {
    OVERDUE: mergeIntervals(result.OVERDUE),
    IN_GRACE: mergeIntervals(result.IN_GRACE),
    DUE_SOON: mergeIntervals(result.DUE_SOON),
    OK: mergeIntervals(result.OK),
  };
}

/** Joins touching intervals; a missing bound is open. */
function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort(
    (left, right) =>
      (left.gte ?? Number.NEGATIVE_INFINITY) -
      (right.gte ?? Number.NEGATIVE_INFINITY),
  );
  const merged: Interval[] = [];
  for (const interval of sorted) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.lte !== undefined &&
      (interval.gte ?? Number.NEGATIVE_INFINITY) <= previous.lte + 1
    ) {
      previous.lte =
        interval.lte === undefined
          ? undefined
          : Math.max(previous.lte, interval.lte);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

/** Highest due month index whose month end lies on or before the window end. */
function maxDueIdxInWindow(windowEndDate: Date): number {
  const idx = monthIndex({
    year: windowEndDate.getUTCFullYear(),
    month: windowEndDate.getUTCMonth() + 1,
  });
  return compareUtcDates(endOfMonthUtc(fromIndex(idx)), windowEndDate) <= 0
    ? idx
    : idx - 1;
}

/** `OR: []` inside an AND does not reliably match nothing in Prisma, so an empty alternative is spelled out. */
function anyOf(clauses: Prisma.VehicleWhereInput[]): Prisma.VehicleWhereInput {
  return clauses.length === 0 ? { id: { in: [] } } : { OR: clauses };
}

function inIntervals(
  column: DueColumn,
  intervals: Interval[],
): Prisma.VehicleWhereInput {
  return anyOf(intervals.map((interval) => ({ [column]: interval })));
}

/** Due month intervals per raw status, separately for normal and annual vehicles (AUT-3664). */
interface StatusIntervals {
  normal: Record<RawStatus, Interval[]>;
  annual: Record<RawStatus, Interval[]>;
}

function inStatuses(
  column: DueColumn,
  intervals: StatusIntervals,
  statuses: RawStatus[],
): Prisma.VehicleWhereInput {
  return anyOf(
    (['normal', 'annual'] as const).map((kind) => ({
      pickerl_annual: kind === 'annual',
      ...inIntervals(
        column,
        statuses.flatMap((status) => intervals[kind][status]),
      ),
    })),
  );
}

/** Annual vehicles that count as OVERDUE without any inspection record; see `computePickerlDue`. */
function annualUnrecordedOverdue(
  column: DueColumn,
  intervals: StatusIntervals,
  today: Date,
): Prisma.VehicleWhereInput {
  const earliest =
    monthIndex({
      year: today.getUTCFullYear(),
      month: today.getUTCMonth() + 1,
    }) - ANNUAL_UNRECORDED_OVERDUE_MONTHS;
  return {
    pickerl_annual: true,
    AND: [
      inIntervals(column, intervals.annual.OVERDUE),
      { [column]: { gte: earliest } },
    ],
  };
}

/** Vehicles named by vehicle/due month pairs of this bucket (rows without due month match by id only). */
function matchPairsWhere(
  allMatches: readonly PickerlOutcomeMatch[] | undefined,
  column: DueColumn,
  nullDue: boolean,
): Prisma.VehicleWhereInput {
  const matches = (allMatches ?? []).filter(
    (match) => (match.dueMonth === null) === nullDue,
  );
  if (nullDue) {
    return { id: { in: matches.map((match) => match.vehicleId) } };
  }
  return anyOf(
    matches.map((match) => ({
      id: match.vehicleId,
      [column]: parseDueMonthIndex(match.dueMonth as string),
    })),
  );
}

/**
 * Contact filter per bucket. A contact counts for a vehicle when its log carries the vehicle's due
 * month (AUT-1041), so the log months are enumerated and matched against the persisted due index.
 * Contacts of former keepers do not count (AUT-3671).
 */
function contactWhere(
  filter: PickerlDueBucketFilter,
  column: DueColumn,
  nullDue: boolean,
): Prisma.VehicleWhereInput | null {
  if (!filter.contacted) {
    return null;
  }
  const matching = (recentFrom?: Date): Prisma.VehicleWhereInput =>
    nullDue
      ? {
          pickerl_contact_logs: {
            some: {
              due_month: null,
              former_keeper: false,
              ...(recentFrom ? { contacted_at: { gte: recentFrom } } : {}),
            },
          },
        }
      : anyOf(
          (filter.contactedDueMonths ?? []).map((dueMonth) => ({
            [column]: parseDueMonthIndex(dueMonth),
            pickerl_contact_logs: {
              some: {
                due_month: dueMonth,
                former_keeper: false,
                ...(recentFrom ? { contacted_at: { gte: recentFrom } } : {}),
              },
            },
          })),
        );
  if (filter.contacted === 'no_answer' || filter.contacted === 'declined') {
    return matchPairsWhere(filter.contactedOutcomeMatches, column, nullDue);
  }
  if (filter.contacted === 'yes') {
    return matching();
  }
  if (filter.contacted === 'no') {
    return { NOT: matching() };
  }
  const days =
    filter.contactedDays && filter.contactedDays > 0
      ? filter.contactedDays
      : DEFAULT_CONTACTED_DAYS;
  const cutoff = new Date(filter.today.getTime() - days * 86_400_000);
  // Latest matching contact is older than the cutoff: one exists, none is as new as the cutoff.
  return { AND: [matching(), { NOT: matching(cutoff) }] };
}

/** Follow-up filter per bucket: the vehicle/due month pairs whose latest contact is due (AUT-1813). */
function followUpWhere(
  filter: PickerlDueBucketFilter,
  column: DueColumn,
  nullDue: boolean,
): Prisma.VehicleWhereInput | null {
  if (!filter.followUpDue) {
    return null;
  }
  return matchPairsWhere(filter.followUpDueMatches, column, nullDue);
}

/** Phone consent filter: vehicles without a consenting customer count as "no". */
function phoneConsentWhere(
  filter: PickerlDueBucketFilter,
): Prisma.VehicleWhereInput | null {
  if (!filter.phoneConsent) {
    return null;
  }
  const consenting = {
    id: { in: [...(filter.phoneConsentVehicleIds ?? [])] },
  };
  return filter.phoneConsent === 'yes' ? consenting : { NOT: consenting };
}

/** Hide, contact and follow-up clauses of one bucket. */
function listFilterWhere(
  filter: PickerlDueBucketFilter,
  column: DueColumn,
  nullDue: boolean,
): Prisma.VehicleWhereInput[] {
  const optional = [
    contactWhere(filter, column, nullDue),
    followUpWhere(filter, column, nullDue),
    phoneConsentWhere(filter),
  ].filter((clause): clause is Prisma.VehicleWhereInput => clause !== null);
  return [hiddenWhere(filter, column, nullDue), ...optional];
}

/** Vehicles whose hide still counts: same vehicle, same keeper and, in this bucket, the same due month. */
function hiddenWhere(
  filter: PickerlDueBucketFilter,
  column: DueColumn,
  nullDue: boolean,
): Prisma.VehicleWhereInput {
  const matches = (filter.hiddenVehicles ?? []).filter(
    (hide) => (hide.dueMonth === null) === nullDue,
  );
  const effective = anyOf(
    matches.map((hide) => ({
      id: hide.vehicleId,
      // `customer_id = x` is unknown for a vehicle without keeper; the guard keeps NOT from dropping that row.
      ...(hide.customerId === null
        ? { customer_id: null }
        : {
            AND: [
              { customer_id: { not: null } },
              { customer_id: hide.customerId },
            ],
          }),
      ...(nullDue
        ? {}
        : { [column]: parseDueMonthIndex(hide.dueMonth as string) }),
    })),
  );
  return filter.onlyHidden ? effective : { NOT: effective };
}

interface BucketOptions {
  windowed: boolean;
  nullDue: boolean;
}

type BucketFactory = (
  id: PickerlDueBucketId,
  parts: Prisma.VehicleWhereInput[],
  options: BucketOptions,
) => PickerlDueBucket;

/** One factory for both rule sets: base, window and list filters around the status clauses. */
function bucketFactory(
  tenantId: string,
  filter: PickerlDueBucketFilter,
  column: DueColumn,
): BucketFactory {
  const maxIdx = filter.windowEndDate
    ? maxDueIdxInWindow(filter.windowEndDate)
    : null;
  const base: Prisma.VehicleWhereInput[] = [
    {
      tenant_id: tenantId,
      inventory_role: 'CUSTOMER',
      decommissioned_at: null,
      // §57a and HU/AU never list each other's vehicles (AUT-4309).
      hu_au_applies: filter.huAu === true,
    },
    ...(filter.search ? [filter.search] : []),
  ];
  const windowed: Prisma.VehicleWhereInput[] =
    maxIdx === null ? [] : [{ [column]: { lte: maxIdx } }];
  return (id, parts, options) => {
    return {
      id,
      orderColumn: options.nullDue ? null : column,
      where: {
        AND: [
          ...base,
          ...parts,
          ...(options.windowed ? windowed : []),
          ...listFilterWhere(filter, column, options.nullDue),
        ],
      },
    };
  };
}

/** German HU/AU: plain month ranges around today, no tolerance and nothing forced to UNKNOWN. */
function huAuBuckets(today: Date, withDue: BucketFactory): PickerlDueBucket[] {
  const column = 'hu_au_due_idx';
  const current = monthIndex({
    year: today.getUTCFullYear(),
    month: today.getUTCMonth() + 1,
  });
  const soonUntil = current + HU_AU_DUE_SOON_MONTHS;
  const dated = { windowed: true, nullDue: false };
  return [
    withDue('OVERDUE', [{ [column]: { lt: current } }], {
      windowed: false,
      nullDue: false,
    }),
    withDue(
      'DUE_SOON',
      [{ [column]: { gte: current, lte: soonUntil } }],
      dated,
    ),
    withDue('OK', [{ [column]: { gt: soonUntil } }], dated),
    withDue('UNKNOWN_NULL', [{ [column]: null }], {
      windowed: false,
      nullDue: true,
    }),
  ];
}

/** §57a: status intervals from the real tolerance rules, plus the UNKNOWN cases. */
function pickerl57aBuckets(
  today: Date,
  column: DueColumn,
  withDue: BucketFactory,
): PickerlDueBucket[] {
  const intervals: StatusIntervals = {
    normal: rawStatusIntervals(today, false),
    annual: rawStatusIntervals(today, true),
  };
  const unforced = { pickerl_forced_unknown: false };
  const noRecord = { pickerl_record_month_idx: null };
  const hasRecord = { pickerl_record_month_idx: { not: null } };
  const recentUnrecorded = annualUnrecordedOverdue(column, intervals, today);

  return [
    // Without a record a vehicle is UNKNOWN (no inspection recorded), not OVERDUE; the one exception
    // are annual vehicles that were due within the last year.
    withDue(
      'OVERDUE',
      [
        unforced,
        {
          OR: [
            { AND: [hasRecord, inStatuses(column, intervals, ['OVERDUE'])] },
            { AND: [noRecord, recentUnrecorded] },
          ],
        },
      ],
      { windowed: false, nullDue: false },
    ),
    // Past the due month but still tolerated; like OVERDUE it is part of every window (AUT-1809).
    withDue(
      'IN_GRACE',
      [unforced, inStatuses(column, intervals, ['IN_GRACE'])],
      {
        windowed: false,
        nullDue: false,
      },
    ),
    withDue(
      'DUE_SOON',
      [unforced, inStatuses(column, intervals, ['DUE_SOON'])],
      {
        windowed: true,
        nullDue: false,
      },
    ),
    withDue('OK', [unforced, inStatuses(column, intervals, ['OK'])], {
      windowed: true,
      nullDue: false,
    }),
    withDue(
      'UNKNOWN_DUE',
      [
        { pickerl_forced_unknown: true },
        { [column]: { not: null } },
        {
          OR: [
            hasRecord,
            inStatuses(column, intervals, ['IN_GRACE', 'DUE_SOON', 'OK']),
            recentUnrecorded,
          ],
        },
      ],
      { windowed: true, nullDue: false },
    ),
    withDue(
      'UNKNOWN_NULL',
      [
        {
          OR: [
            { [column]: null },
            {
              AND: [
                noRecord,
                inStatuses(column, intervals, ['OVERDUE']),
                { NOT: recentUnrecorded },
              ],
            },
          ],
        },
      ],
      { windowed: false, nullDue: true },
    ),
  ];
}

/** Buckets in list order for the filter; empty buckets are dropped. */
export function buildPickerlDueBuckets(
  tenantId: string,
  filter: PickerlDueBucketFilter,
): PickerlDueBucket[] {
  const column: DueColumn = filter.huAu
    ? 'hu_au_due_idx'
    : pickerlDueColumn(filter.today);
  const withDue = bucketFactory(tenantId, filter, column);
  const all = filter.huAu
    ? huAuBuckets(filter.today, withDue)
    : pickerl57aBuckets(filter.today, column, withDue);

  return all
    .filter((bucket) => {
      if (filter.status === 'UNKNOWN') {
        return bucket.id.startsWith('UNKNOWN');
      }
      if (filter.status) {
        return bucket.id === filter.status;
      }
      return !(filter.excludeUnknown && bucket.id.startsWith('UNKNOWN'));
    })
    .filter(
      (bucket) =>
        // Rows without a due month only appear in a windowed list when UNKNOWN is asked for (AUT-380).
        !(
          bucket.id === 'UNKNOWN_NULL' &&
          filter.windowEndDate &&
          filter.status !== 'UNKNOWN'
        ),
    );
}

export function pickerlDueOrderBy(
  bucket: PickerlDueBucket,
): Prisma.VehicleOrderByWithRelationInput[] {
  return bucket.orderColumn
    ? [{ [bucket.orderColumn]: 'asc' }, { id: 'asc' }]
    : [{ id: 'asc' }];
}
