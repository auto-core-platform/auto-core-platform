import type { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  orderWeights,
  splitByWeights,
} from './workshop-kpi-labor-allocation.js';
import {
  enumerateDates,
  localDateForInstant,
  reportPeriodKey,
} from './workshop-kpi-reports.math.js';
import type { WorkshopKpiReportRowDto } from './dto/workshop-kpi-reports.dto.js';

/** AUT-3975: performance figures need at least this many people behind them. */
const MIN_PEOPLE = 3;

/**
 * Clocked people are split by productive share: utilisation counts productive time only, so
 * each group must be large enough alone, or its hours can be read or subtracted.
 */
export type PersonBasis = 'productive' | 'nonProductive' | 'available';

/** Figures from invoices and credit notes; each needs its own people behind it. */
const AMOUNT_BASES = [
  'soldHours',
  'laborRevenue',
  'partsRevenue',
  'feesRevenue',
] as const;
export type AmountBasis = (typeof AMOUNT_BASES)[number];

/** Net share of an amount per person, so a share that is credited again counts for nobody. */
type Shares = Map<string, Prisma.Decimal>;

type Slice = Record<PersonBasis, Set<string>> & Record<AmountBasis, Shares>;

/**
 * Who stands behind the figures, per slice of one calendar week within one month. Week rows,
 * month rows and the total are all unions of these slices, so subtracting one view from
 * another cannot leave a slice with one or two people.
 */
export type PeopleBySlice = Map<string, Slice>;

function sliceKey(isoDate: string): string {
  return `${reportPeriodKey(isoDate, 'week')}|${isoDate.slice(0, 7)}`;
}

function sliceOf(people: PeopleBySlice, isoDate: string): Slice {
  const key = sliceKey(isoDate);
  let slice = people.get(key);
  if (!slice) {
    slice = {
      productive: new Set(),
      nonProductive: new Set(),
      available: new Set(),
      soldHours: new Map(),
      laborRevenue: new Map(),
      partsRevenue: new Map(),
      feesRevenue: new Map(),
    };
    people.set(key, slice);
  }
  return slice;
}

export function addPerson(
  people: PeopleBySlice,
  basis: PersonBasis,
  isoDate: string,
  employeeId: string,
): void {
  sliceOf(people, isoDate)[basis].add(employeeId);
}

function addTo(shares: Shares, employeeId: string, amount: Prisma.Decimal) {
  shares.set(employeeId, shares.get(employeeId)?.plus(amount) ?? amount);
}

export function addShare(
  people: PeopleBySlice,
  basis: AmountBasis,
  isoDate: string,
  employeeId: string,
  amount: Prisma.Decimal,
): void {
  addTo(sliceOf(people, isoDate)[basis], employeeId, amount);
}

type PeopleBuckets = {
  people: PeopleBySlice;
  timezone: string;
  mechanics: ReadonlyMap<string, unknown>;
};

/** Every local day a clocked interval touches counts its employee as having clocked. */
export function addWorkedPerson(
  buckets: PeopleBuckets,
  employeeId: string,
  start: Date,
  end: Date,
  productive: boolean,
): void {
  const basis = productive ? 'productive' : 'nonProductive';
  const first = localDateForInstant(start, buckets.timezone);
  const last = localDateForInstant(
    new Date(end.getTime() - 1),
    buckets.timezone,
  );
  for (const date of enumerateDates(first, last)) {
    addPerson(buckets.people, basis, date, employeeId);
  }
}

/** Records each person's share of the amounts of an invoice or credit note, split like the report. */
export function addSoldPeople(
  buckets: PeopleBuckets,
  order: {
    tasks: ReadonlyArray<{
      labor_entries: Parameters<typeof orderWeights>[1][number][];
    }>;
  },
  laborByMechanic: Map<string, Prisma.Decimal>,
  amounts: Record<AmountBasis, Prisma.Decimal>,
  isoDate: string,
): void {
  const { weights } = orderWeights(
    laborByMechanic,
    order.tasks.flatMap((task) => task.labor_entries),
    (employeeId) => buckets.mechanics.has(employeeId),
  );
  if (weights.length === 0) return;
  // Same order as the report's split, so a credit note cancels its invoice to the cent.
  weights.sort(([a], [b]) => a.localeCompare(b));
  for (const basis of AMOUNT_BASES) {
    const shares = splitByWeights(
      amounts[basis],
      weights.map(([, weight]) => weight),
    );
    weights.forEach(([employeeId], index) =>
      addShare(buckets.people, basis, isoDate, employeeId, shares[index]),
    );
  }
}

/** Per-person figures need the right AND the tenant's opt-in (AUT-3975). */
export async function mayEvaluatePeople(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  permissionResolver: PermissionResolver | undefined,
  tenantId: string,
): Promise<boolean> {
  const holdsRight = await callerHoldsPermission(
    tenantContext,
    permissionResolver,
    'report.workshop_kpi.mechanic.read',
  );
  if (!holdsRight) return false;
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId },
    select: { person_report_enabled_at: true },
  });
  return tenant?.person_report_enabled_at != null;
}

function contributors(shares: Shares): number {
  return [...shares.values()].filter(
    (amount) => !amount.toDecimalPlaces(2).isZero(),
  ).length;
}

/** Net contributors per amount over all slices together: a credit in one week can cancel a share. */
function contributorsOverall(slices: readonly Slice[]): number[] {
  return AMOUNT_BASES.map((basis) => {
    const net: Shares = new Map();
    for (const slice of slices) {
      for (const [employeeId, amount] of slice[basis]) {
        addTo(net, employeeId, amount);
      }
    }
    return contributors(net);
  });
}

/**
 * True when the figures of these days may be shown without the per-person right: every slice
 * has no one or at least three people per basis, and at least one slice has someone.
 */
export function enoughPeople(
  people: PeopleBySlice,
  dates: readonly string[],
): boolean {
  const slices = [...new Set(dates.map(sliceKey))].flatMap(
    (key) => people.get(key) ?? [],
  );
  const sizes = [
    ...slices.flatMap((slice) => [
      slice.productive.size,
      slice.nonProductive.size,
      slice.available.size,
      ...AMOUNT_BASES.map((basis) => contributors(slice[basis])),
    ]),
    ...contributorsOverall(slices),
  ];
  return (
    sizes.some((size) => size >= MIN_PEOPLE) &&
    sizes.every((size) => size === 0 || size >= MIN_PEOPLE)
  );
}

/** Removes every figure that describes work performance; total revenue and order count stay. */
export function withoutPersonFigures(
  row: WorkshopKpiReportRowDto,
): WorkshopKpiReportRowDto {
  return {
    ...row,
    figures_hidden: true,
    utilisation_clocked_hours: null,
    available_hours: null,
    attended_hours: null,
    clocked_hours: null,
    sold_hours: null,
    labor_net_revenue: null,
    parts_net_revenue: null,
    fees_net_revenue: null,
    utilisation_percent: null,
    presence_utilisation_percent: null,
    productivity_percent: null,
    missing_attendance_days: null,
    effective_hourly_rate: null,
    revenue_per_clocked_hour: null,
  };
}
