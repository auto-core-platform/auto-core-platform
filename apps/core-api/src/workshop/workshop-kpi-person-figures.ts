import { reportPeriodKey } from './workshop-kpi-reports.math.js';
import type { WorkshopKpiReportRowDto } from './dto/workshop-kpi-reports.dto.js';

/** AUT-3975: performance figures need at least this many people behind them. */
const MIN_PEOPLE = 3;

export type PersonBasis = 'worked' | 'available' | 'sold';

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
    slice = { worked: new Set(), available: new Set(), sold: new Set() };
    people.set(key, slice);
  }
  slice[basis].add(employeeId);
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
    return slice
      ? [slice.worked.size, slice.available.size, slice.sold.size]
      : [];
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
