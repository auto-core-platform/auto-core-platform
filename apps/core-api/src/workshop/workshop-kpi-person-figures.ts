import type { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { orderWeights } from './workshop-kpi-labor-allocation.js';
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
export type PersonBasis = 'productive' | 'nonProductive' | 'available' | 'sold';

/**
 * Who stands behind the figures, per slice of one calendar week within one month. Week rows,
 * month rows and the total are all unions of these slices, so subtracting one view from
 * another cannot leave a slice with one or two people.
 */
export type PeopleBySlice = Map<string, Record<PersonBasis, Set<string>>>;

function sliceKey(isoDate: string): string {
  return `${reportPeriodKey(isoDate, 'week')}|${isoDate.slice(0, 7)}`;
}

export function addPerson(
  people: PeopleBySlice,
  basis: PersonBasis,
  isoDate: string,
  employeeId: string,
): void {
  const key = sliceKey(isoDate);
  let slice = people.get(key);
  if (!slice) {
    slice = {
      productive: new Set(),
      nonProductive: new Set(),
      available: new Set(),
      sold: new Set(),
    };
    people.set(key, slice);
  }
  slice[basis].add(employeeId);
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

/** Records who stands behind the labor time and labor revenue of an invoice or credit note. */
export function addSoldPeople(
  buckets: PeopleBuckets,
  order: {
    tasks: ReadonlyArray<{
      labor_entries: Parameters<typeof orderWeights>[1][number][];
    }>;
  },
  laborByMechanic: Map<string, Prisma.Decimal>,
  amounts: { soldHours: Prisma.Decimal; laborRevenue: Prisma.Decimal },
  isoDate: string,
): void {
  if (amounts.soldHours.isZero() && amounts.laborRevenue.isZero()) return;
  const { weights } = orderWeights(
    laborByMechanic,
    order.tasks.flatMap((task) => task.labor_entries),
    (employeeId) => buckets.mechanics.has(employeeId),
  );
  for (const [employeeId, weight] of weights) {
    // Clocked on a task without labor lines: nothing of the sold figures is theirs.
    if (weight.isZero()) continue;
    addPerson(buckets.people, 'sold', isoDate, employeeId);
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

/**
 * True when the figures of these days may be shown without the per-person right: every slice
 * has no one or at least three people per basis, and at least one slice has someone.
 */
export function enoughPeople(
  people: PeopleBySlice,
  dates: readonly string[],
): boolean {
  const sizes = [...new Set(dates.map(sliceKey))].flatMap((key) => {
    const slice = people.get(key);
    return slice ? Object.values(slice).map((group) => group.size) : [];
  });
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
