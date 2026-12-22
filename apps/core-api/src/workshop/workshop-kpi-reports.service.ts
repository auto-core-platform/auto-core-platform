import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditNoteStatus,
  EmployeeRole,
  InvoiceStatus,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  findProductivityRecords,
  indexProductivity,
  productivityOn,
  type ProductivityRecord,
  type ProductivityState,
} from '../employee/employee-productivity.js';
import { canReadBoardAttendance } from './workshop-board-presence.helpers.js';
import {
  dateOnly,
  effectiveEndDate,
  availableMinutesOnDate,
  formatAsOf,
  siteAsOf,
  type AsOf,
  leaveMinutesByEmployeeDate,
  resolveSchedule,
} from './workshop-kpi-schedule.js';
import {
  attendanceForDay,
  buildAttendanceIndex,
  loadKpiAttendanceEvents,
  type KpiAttendanceEvent,
  type KpiAttendanceIndex,
} from './workshop-kpi-attendance.js';
import {
  averageDailyStockValue,
  calculatePartsTurnover,
  calculateProductivity,
  calculateRevenuePerClockedHour,
  calculateUtilisation,
  enumerateDates,
  localDateStartUtc,
  localDateForInstant,
  toIsoDate,
  reportPeriodBounds,
  reportPeriodKey,
  splitLaborIntervalByPeriod,
} from './workshop-kpi-reports.math.js';
import {
  lastClockedDatesByEmployee,
  targetDatesFor,
} from './workshop-kpi-target-dates.js';
import { loadThroughput } from './workshop-kpi-throughput.js';
import { loadUnbilledWork } from './workshop-kpi-unbilled.js';
import {
  collectInternalTransferKeys,
  isRealReceipt,
  summarizeIssues,
} from './workshop-kpi-parts-turnover.helpers.js';
import {
  collectOpenEntries,
  openEntriesQuery,
} from './workshop-kpi-open-entries.js';
import type {
  WorkshopKpiReportQueryDto,
  WorkshopKpiReportResponseDto,
  WorkshopKpiReportRowDto,
} from './dto/workshop-kpi-reports.dto.js';

const DEFAULT_SLOW_MOVER_DAYS = 90;
const SLOW_MOVER_LIMIT = 10;
const MAX_REPORT_DAYS = 366;
const FINAL_INVOICE_STATUSES = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

type MetricAccumulator = {
  key: string;
  period: string;
  mechanicId: string | null;
  mechanicName: string | null;
  mechanicInactive: boolean;
  /** Role and productive share at the end of the row's period; null for rows without a person. */
  state: ProductivityState | null;
  availableMinutes: number;
  attendedMinutes: number;
  /** Attendance and clocked time of days with a productive share: the utilisation bases. */
  productiveAttendedMinutes: number;
  productiveClockedHours: Prisma.Decimal;
  missingAttendanceDays: number;
  clockedHours: Prisma.Decimal;
  soldHours: Prisma.Decimal;
  laborRevenue: Prisma.Decimal;
  partsRevenue: Prisma.Decimal;
  feesRevenue: Prisma.Decimal;
  revenue: Prisma.Decimal;
  closedOrders: number;
  openEntries: number;
};

type ClosedLaborEntry = {
  employee_id: string;
  started_at: Date;
  ended_at: Date;
};

type InventoryBalance = {
  quantity: Prisma.Decimal;
  stockValue: Prisma.Decimal;
  unvaluedQuantity: Prisma.Decimal;
};

const UNASSIGNED_ROW_KEY = 'unassigned';

function createAccumulator(
  key: string,
  period: string,
  mechanicId: string | null,
  mechanicName: string | null,
  mechanicInactive = false,
  state: ProductivityState | null = null,
): MetricAccumulator {
  return {
    key,
    period,
    mechanicId,
    mechanicName,
    mechanicInactive,
    state,
    availableMinutes: 0,
    attendedMinutes: 0,
    productiveAttendedMinutes: 0,
    productiveClockedHours: new Prisma.Decimal(0),
    missingAttendanceDays: 0,
    clockedHours: new Prisma.Decimal(0),
    soldHours: new Prisma.Decimal(0),
    laborRevenue: new Prisma.Decimal(0),
    partsRevenue: new Prisma.Decimal(0),
    feesRevenue: new Prisma.Decimal(0),
    revenue: new Prisma.Decimal(0),
    closedOrders: 0,
    openEntries: 0,
  };
}

function roundHours(minutes: number): Prisma.Decimal {
  return new Prisma.Decimal(minutes).dividedBy(60);
}

function hourlyRates(
  laborRevenue: Prisma.Decimal,
  soldHours: Prisma.Decimal,
  clockedHours: Prisma.Decimal,
): { effective: string | null; perClocked: string | null } {
  return {
    effective: soldHours.greaterThan(0)
      ? laborRevenue.dividedBy(soldHours).toFixed(2)
      : null,
    perClocked:
      calculateRevenuePerClockedHour(laborRevenue, clockedHours)?.toFixed(2) ??
      null,
  };
}

function rowFromAccumulator(
  value: MetricAccumulator,
  query: WorkshopKpiReportQueryDto,
): WorkshopKpiReportRowDto {
  const bounds = reportPeriodBounds(value.period, query.from, query.to);
  const availableHours = roundHours(value.availableMinutes);
  const attendedHours = roundHours(value.attendedMinutes);
  const avgRevenue =
    value.closedOrders > 0 ? value.revenue.dividedBy(value.closedOrders) : null;
  const rates = hourlyRates(
    value.laborRevenue,
    value.soldHours,
    value.clockedHours,
  );
  return {
    key: value.key,
    period: value.period,
    period_start: bounds.start,
    period_end: bounds.end,
    period_partial: bounds.partial,
    mechanic_id: value.mechanicId,
    mechanic_name: value.mechanicName,
    mechanic_inactive: value.mechanicInactive,
    mechanic_apprentice: value.state?.role === EmployeeRole.APPRENTICE,
    mechanic_productive_percent: value.state?.productive_percent ?? null,
    utilisation_clocked_hours: value.productiveClockedHours.toFixed(2),
    available_hours: availableHours.toFixed(2),
    attended_hours: attendedHours.toFixed(2),
    clocked_hours: value.clockedHours.toFixed(2),
    sold_hours: value.soldHours.toFixed(2),
    labor_net_revenue: value.laborRevenue.toFixed(2),
    parts_net_revenue: value.partsRevenue.toFixed(2),
    fees_net_revenue: value.feesRevenue.toFixed(2),
    utilisation_percent:
      calculateUtilisation(
        value.productiveClockedHours,
        availableHours,
      )?.toFixed(2) ?? null,
    presence_utilisation_percent:
      calculateUtilisation(
        value.productiveClockedHours,
        roundHours(value.productiveAttendedMinutes),
      )?.toFixed(2) ?? null,
    productivity_percent:
      calculateProductivity(value.soldHours, value.clockedHours)?.toFixed(2) ??
      null,
    missing_attendance_days: value.missingAttendanceDays,
    closed_orders: value.closedOrders,
    average_net_revenue_per_order: avgRevenue?.toFixed(2) ?? null,
    effective_hourly_rate: rates.effective,
    revenue_per_clocked_hour: rates.perClocked,
    open_labor_entry_count: value.openEntries,
  };
}

/** Attendance figures are HR data: without hr.attendance.read they are null, not zero. */
function withAttendanceAccess(
  row: WorkshopKpiReportRowDto,
  allowed: boolean,
): WorkshopKpiReportRowDto {
  return allowed
    ? row
    : {
        ...row,
        attended_hours: null,
        presence_utilisation_percent: null,
        missing_attendance_days: null,
      };
}

/** All clocked time counts; only time of productive days counts towards utilisation. */
/** Attendance is counted on productive days only: without any, the figures are empty, not zero. */
function tracksAttendance(entry: MetricAccumulator): boolean {
  return entry.state?.productive_percent !== 0 || entry.attendedMinutes > 0;
}

function addHours(
  target: MetricAccumulator,
  hours: Prisma.Decimal,
  productive: boolean,
): void {
  target.clockedHours = target.clockedHours.plus(hours);
  if (productive) {
    target.productiveClockedHours = target.productiveClockedHours.plus(hours);
  }
}

function decimal(value: Prisma.Decimal | null | undefined): Prisma.Decimal {
  return value ?? new Prisma.Decimal(0);
}

const invoiceItemSelect = {
  workshop_task_line_item_id: true,
  is_shop_supplies: true,
  quantity: true,
  unit_price: true,
  line_total: true,
} satisfies Prisma.InvoiceItemSelect;

function workshopOrderSelect(tenantId: string) {
  return {
    select: {
      id: true,
      order_number: true,
      mechanic_id: true,
      tasks: {
        where: { tenant_id: tenantId },
        select: {
          mechanic_id: true,
          line_items: {
            where: { tenant_id: tenantId },
            select: {
              id: true,
              type: true,
              quantity: true,
            },
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderDefaultArgs;
}

type ReportData = Awaited<
  ReturnType<WorkshopKpiReportsService['loadReportData']>
>;
type ReportInvoice = ReportData['invoices'][number];
type ReportOrder = NonNullable<ReportInvoice['workshop_order']>;
type ReportCreditNote = ReportData['creditNotes'][number];

type ReportBuckets = {
  query: WorkshopKpiReportQueryDto;
  timezone: string;
  mechanics: Map<string, MetricAccumulator>;
  roles: Map<string, EmployeeRole>;
  productivity: Map<string, ProductivityRecord[]>;
  /** Mechanic x period cells (mechanic grouping with a period unit), created on demand. */
  mechanicPeriods: Map<string, MetricAccumulator>;
  /** Unassigned work per period (mechanic grouping with a period unit). */
  unassignedPeriods: Map<string, MetricAccumulator>;
  periods: Map<string, MetricAccumulator>;
  reportMechanicIds: Set<string>;
  /** Invoiced work no mechanic can be assigned to (mechanic grouping only). */
  unassigned: MetricAccumulator;
  unassignedOrders: Map<string, string>;
};

type InvoiceAmounts = {
  soldHours: Prisma.Decimal;
  laborRevenue: Prisma.Decimal;
  partsRevenue: Prisma.Decimal;
  feesRevenue: Prisma.Decimal;
};

type InvoiceTotals = InvoiceAmounts & {
  orderIds: Set<string>;
  /** Negative sum of credited net amounts in the range. */
  creditedNet: Prisma.Decimal;
};

/** Workshop line id -> line type: the stable origin of an invoice line. */
type LineTypeIndex = Map<string, WorkshopLineItemType>;

function rangeLabel(query: WorkshopKpiReportQueryDto): string {
  return `${query.from}–${query.to}`;
}

/** Period unit of the rows: week/month grouping, or mechanic rows split per period; null = whole range. */
function periodUnit(query: WorkshopKpiReportQueryDto): 'week' | 'month' | null {
  if (query.groupBy !== 'mechanic') return query.groupBy;
  return query.period === 'week' || query.period === 'month'
    ? query.period
    : null;
}

function periodForDate(
  query: WorkshopKpiReportQueryDto,
  isoDate: string,
): string {
  const unit = periodUnit(query);
  return unit ? reportPeriodKey(isoDate, unit) : rangeLabel(query);
}

function periodForInstant(buckets: ReportBuckets, instant: Date): string {
  return periodForDate(
    buckets.query,
    localDateForInstant(instant, buckets.timezone),
  );
}

function createBuckets(
  query: WorkshopKpiReportQueryDto,
  timezone: string,
  employees: ReportData['employees'],
  productivityRecords: ProductivityRecord[],
  dates: string[],
): ReportBuckets {
  const periodKeys = [
    ...new Set(dates.map((date) => periodForDate(query, date))),
  ];
  const productivity = indexProductivity(productivityRecords);
  return {
    query,
    timezone,
    productivity,
    roles: new Map(employees.map((employee) => [employee.id, employee.role])),
    mechanics: new Map(
      employees.map((employee) => [
        employee.id,
        createAccumulator(
          employee.id,
          rangeLabel(query),
          employee.id,
          employee.name,
          !employee.is_active,
          productivityOn(
            productivity.get(employee.id),
            employee.role,
            query.to,
          ),
        ),
      ]),
    ),
    mechanicPeriods: new Map(),
    unassignedPeriods: new Map(),
    periods: new Map(
      periodKeys.map((period) => [
        period,
        createAccumulator(period, period, null, null),
      ]),
    ),
    reportMechanicIds: new Set<string>(),
    unassigned: createAccumulator(
      UNASSIGNED_ROW_KEY,
      rangeLabel(query),
      null,
      null,
    ),
    unassignedOrders: new Map<string, string>(),
  };
}

/** Role and productive share of an employee on a day; undefined for unknown ids. */
function stateOn(
  buckets: ReportBuckets,
  employeeId: string,
  isoDate: string,
): ProductivityState | undefined {
  const role = buckets.roles.get(employeeId);
  return (
    role && productivityOn(buckets.productivity.get(employeeId), role, isoDate)
  );
}

function bucketFor(
  buckets: ReportBuckets,
  employeeId: string,
  period: string,
): MetricAccumulator | undefined {
  if (buckets.query.groupBy !== 'mechanic') return buckets.periods.get(period);
  const base = buckets.mechanics.get(employeeId);
  if (!base || !periodUnit(buckets.query)) return base;
  const key = `${employeeId}:${period}`;
  let cell = buckets.mechanicPeriods.get(key);
  if (!cell) {
    cell = createAccumulator(
      key,
      period,
      employeeId,
      base.mechanicName,
      base.mechanicInactive,
      stateOn(
        buckets,
        employeeId,
        reportPeriodBounds(period, buckets.query.from, buckets.query.to).end,
      ),
    );
    buckets.mechanicPeriods.set(key, cell);
  }
  return cell;
}

function unassignedFor(
  buckets: ReportBuckets,
  period: string,
): MetricAccumulator {
  if (!periodUnit(buckets.query)) return buckets.unassigned;
  let cell = buckets.unassignedPeriods.get(period);
  if (!cell) {
    cell = createAccumulator(
      `${UNASSIGNED_ROW_KEY}:${period}`,
      period,
      null,
      null,
    );
    buckets.unassignedPeriods.set(period, cell);
  }
  return cell;
}

function addAttendance(
  accumulator: MetricAccumulator,
  attendance: KpiAttendanceIndex | null,
  employeeId: string,
  date: string,
  availableMinutes: number,
  leaveMinutes: number | undefined,
  productivePercent: number,
): void {
  if (!attendance) return;
  const day = attendanceForDay(
    attendance,
    employeeId,
    date,
    availableMinutes,
    leaveMinutes,
  );
  accumulator.attendedMinutes += day.attendedMinutes;
  accumulator.productiveAttendedMinutes +=
    (day.attendedMinutes * productivePercent) / 100;
  accumulator.missingAttendanceDays += day.missing ? 1 : 0;
}

type AvailabilityContext = {
  buckets: ReportBuckets;
  data: Pick<
    ReportData,
    'employees' | 'schedules' | 'leaveRequests' | 'holidays'
  >;
  leaveAllocations: Map<string, number>;
  attendance: KpiAttendanceIndex | null;
  asOf: AsOf;
};

/** One employee day at the report site; true when a productive day has no site in the schedule. */
function addAvailableDay(
  context: AvailabilityContext,
  employee: { id: string; name: string },
  date: string,
): boolean {
  const { buckets, data, asOf } = context;
  const percent = stateOn(buckets, employee.id, date)?.productive_percent ?? 0;
  if (percent === 0) return false;
  const schedule = resolveSchedule(data.schedules, employee.id, date);
  if (!schedule?.site_id) return true;
  const siteId = buckets.query.siteId;
  if (schedule.site_id !== siteId) return false;
  buckets.reportMechanicIds.add(employee.id);
  const leaveMinutes = context.leaveAllocations.get(
    `${employee.id}:${siteId}:${date}`,
  );
  const scheduledMinutes = availableMinutesOnDate(
    employee.name,
    schedule,
    date,
    leaveMinutes,
    data.holidays,
    asOf,
  );
  const accumulator = bucketFor(
    buckets,
    employee.id,
    periodForDate(buckets.query, date),
  );
  if (!accumulator) return false;
  accumulator.availableMinutes += Math.round(
    (scheduledMinutes * percent) / 100,
  );
  addAttendance(
    accumulator,
    context.attendance,
    employee.id,
    date,
    scheduledMinutes,
    leaveMinutes,
    percent,
  );
  return false;
}

/** Adds the productive share of scheduled time at the site; returns productive employees without a site on some day. */
function addAvailableMinutes(
  buckets: ReportBuckets,
  data: AvailabilityContext['data'],
  dates: string[],
  attendance: KpiAttendanceIndex | null,
  lastClockedDates: ReadonlyMap<string, string>,
  asOf: AsOf,
): Set<string> {
  const context: AvailabilityContext = {
    buckets,
    data,
    leaveAllocations: leaveMinutesByEmployeeDate(
      data.leaveRequests,
      data.schedules,
    ),
    attendance,
    asOf,
  };
  const employeesMissingSite = new Set<string>();
  for (const employee of data.employees) {
    // Inactive mechanics keep target hours only up to their last clocked day, so target and booked hours cover the same days.
    const lastClocked = lastClockedDates.get(employee.id);
    for (const date of targetDatesFor(employee, dates, lastClocked)) {
      if (addAvailableDay(context, employee, date)) {
        employeesMissingSite.add(employee.id);
      }
    }
  }
  return employeesMissingSite;
}

function unassignedMechanics(
  employees: ReadonlyArray<{ id: string; name: string }>,
  missingIds: ReadonlySet<string>,
): Array<{ id: string; name: string }> {
  return employees
    .filter((employee) => missingIds.has(employee.id))
    .map((employee) => ({ id: employee.id, name: employee.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

function clockedSplits(
  buckets: ReportBuckets,
  start: Date,
  end: Date,
): Array<{ period: string; hours: Prisma.Decimal }> {
  const { query } = buckets;
  const unit = periodUnit(query);
  if (!unit) {
    const minutes = (end.getTime() - start.getTime()) / 60_000;
    return [
      {
        period: rangeLabel(query),
        hours: new Prisma.Decimal(minutes).dividedBy(60),
      },
    ];
  }
  return splitLaborIntervalByPeriod(start, end, buckets.timezone, unit);
}

function addClockedHours(
  buckets: ReportBuckets,
  entries: ClosedLaborEntry[],
  rangeStart: Date,
  rangeEnd: Date,
): void {
  for (const entry of entries) {
    if (!buckets.mechanics.has(entry.employee_id) || !entry.ended_at) continue;
    buckets.reportMechanicIds.add(entry.employee_id);
    const clippedStart = new Date(
      Math.max(entry.started_at.getTime(), rangeStart.getTime()),
    );
    const clippedEnd = new Date(
      Math.min(entry.ended_at.getTime(), rangeEnd.getTime()),
    );
    if (clippedEnd <= clippedStart) continue;
    const day = localDateForInstant(clippedStart, buckets.timezone);
    const productive =
      (stateOn(buckets, entry.employee_id, day)?.productive_percent ?? 0) > 0;
    for (const split of clockedSplits(buckets, clippedStart, clippedEnd)) {
      const accumulator = bucketFor(buckets, entry.employee_id, split.period);
      if (accumulator) addHours(accumulator, split.hours, productive);
    }
  }
}

function indexLineTypes(tasks: ReportOrder['tasks']): LineTypeIndex {
  const index: LineTypeIndex = new Map();
  for (const task of tasks) {
    for (const line of task.line_items) index.set(line.id, line.type);
  }
  return index;
}

function emptyAmounts(): InvoiceAmounts {
  return {
    soldHours: new Prisma.Decimal(0),
    laborRevenue: new Prisma.Decimal(0),
    partsRevenue: new Prisma.Decimal(0),
    feesRevenue: new Prisma.Decimal(0),
  };
}

type ClassifiableLine = {
  workshop_task_line_item_id: string | null;
  is_shop_supplies: boolean;
};

/**
 * Type of an invoice line from the workshop line it references; never from text or
 * revenue group. The shop-supplies surcharge counts as fee; other lines without a
 * workshop line (manual lines) count as parts.
 */
function invoiceLineType(
  item: ClassifiableLine,
  index: LineTypeIndex,
): WorkshopLineItemType {
  // The automatic shop-supplies surcharge has no workshop line; a structural flag types it.
  if (item.is_shop_supplies) return WorkshopLineItemType.FEE;
  return (
    (item.workshop_task_line_item_id
      ? index.get(item.workshop_task_line_item_id)
      : undefined) ?? WorkshopLineItemType.PART
  );
}

function addLine(
  amounts: InvoiceAmounts,
  type: WorkshopLineItemType,
  net: Prisma.Decimal,
  hours: Prisma.Decimal,
): void {
  if (type === WorkshopLineItemType.LABOR) {
    amounts.laborRevenue = amounts.laborRevenue.plus(net);
    amounts.soldHours = amounts.soldHours.plus(hours);
  } else if (type === WorkshopLineItemType.FEE) {
    amounts.feesRevenue = amounts.feesRevenue.plus(net);
  } else {
    amounts.partsRevenue = amounts.partsRevenue.plus(net);
  }
}

/** Scales the revenue split to the document net (overall discount); fees take the rounding rest. */
function scaleToDocumentNet(
  amounts: InvoiceAmounts,
  documentNet: Prisma.Decimal,
): InvoiceAmounts {
  const lineSum = amounts.laborRevenue
    .plus(amounts.partsRevenue)
    .plus(amounts.feesRevenue);
  if (lineSum.isZero() || lineSum.equals(documentNet)) return amounts;
  const factor = documentNet.dividedBy(lineSum);
  const laborRevenue = amounts.laborRevenue.mul(factor);
  const partsRevenue = amounts.partsRevenue.mul(factor);
  return {
    soldHours: amounts.soldHours,
    laborRevenue,
    partsRevenue,
    feesRevenue: documentNet.minus(laborRevenue).minus(partsRevenue),
  };
}

function invoiceAmounts(
  items: ReportInvoice['items'],
  tasks: ReportOrder['tasks'],
  documentNet: Prisma.Decimal,
): InvoiceAmounts {
  const index = indexLineTypes(tasks);
  const amounts = emptyAmounts();
  for (const item of items) {
    const lineNet = item.line_total ?? item.quantity.mul(item.unit_price);
    addLine(amounts, invoiceLineType(item, index), lineNet, item.quantity);
  }
  return scaleToDocumentNet(amounts, documentNet);
}

function laborHoursByMechanic(
  buckets: ReportBuckets,
  order: ReportOrder,
): Map<string, Prisma.Decimal> {
  const laborByMechanic = new Map<string, Prisma.Decimal>();
  for (const task of order.tasks) {
    const assignedMechanic = task.mechanic_id ?? order.mechanic_id;
    if (!assignedMechanic || !buckets.mechanics.has(assignedMechanic)) continue;
    buckets.reportMechanicIds.add(assignedMechanic);
    const taskHours = task.line_items
      .filter((line) => line.type === WorkshopLineItemType.LABOR)
      .reduce(
        (total, line) => total.plus(line.quantity),
        new Prisma.Decimal(0),
      );
    laborByMechanic.set(
      assignedMechanic,
      (laborByMechanic.get(assignedMechanic) ?? new Prisma.Decimal(0)).plus(
        taskHours,
      ),
    );
  }
  return laborByMechanic;
}

function addInvoiceAmounts(
  target: MetricAccumulator,
  amounts: InvoiceAmounts,
  revenue: Prisma.Decimal,
  orderDelta = 1,
): void {
  target.soldHours = target.soldHours.plus(amounts.soldHours);
  target.revenue = target.revenue.plus(revenue);
  target.laborRevenue = target.laborRevenue.plus(amounts.laborRevenue);
  target.partsRevenue = target.partsRevenue.plus(amounts.partsRevenue);
  target.feesRevenue = target.feesRevenue.plus(amounts.feesRevenue);
  target.closedOrders += orderDelta;
}

/** Shares an invoice by labor hours; without labor hours revenue is split evenly and no hours are sold. */
function addInvoiceToMechanics(
  buckets: ReportBuckets,
  order: ReportOrder,
  laborByMechanic: Map<string, Prisma.Decimal>,
  period: string,
  amounts: InvoiceAmounts,
  totalNet: Prisma.Decimal,
  orderDelta = 1,
): void {
  const allocations = [...laborByMechanic.entries()];
  if (allocations.length === 0) {
    addInvoiceAmounts(
      unassignedFor(buckets, period),
      amounts,
      decimal(totalNet),
      orderDelta,
    );
    if (orderDelta > 0) {
      buckets.unassignedOrders.set(order.id, order.order_number);
    }
    return;
  }
  const assignedLaborHours = allocations.reduce(
    (total, [, hours]) => total.plus(hours),
    new Prisma.Decimal(0),
  );
  for (const [employeeId, laborHours] of allocations) {
    const accumulator = bucketFor(buckets, employeeId, period);
    if (!accumulator) continue;
    const mechanicShare = assignedLaborHours.isZero()
      ? new Prisma.Decimal(1).dividedBy(allocations.length)
      : laborHours.dividedBy(assignedLaborHours);
    addInvoiceAmounts(
      accumulator,
      {
        soldHours: amounts.soldHours.mul(
          assignedLaborHours.isZero() ? new Prisma.Decimal(0) : mechanicShare,
        ),
        laborRevenue: amounts.laborRevenue.mul(mechanicShare),
        partsRevenue: amounts.partsRevenue.mul(mechanicShare),
        feesRevenue: amounts.feesRevenue.mul(mechanicShare),
      },
      decimal(totalNet).mul(mechanicShare),
      orderDelta,
    );
  }
}

function addAmountsToTotals(
  totals: InvoiceTotals,
  amounts: InvoiceAmounts,
): void {
  totals.soldHours = totals.soldHours.plus(amounts.soldHours);
  totals.laborRevenue = totals.laborRevenue.plus(amounts.laborRevenue);
  totals.partsRevenue = totals.partsRevenue.plus(amounts.partsRevenue);
  totals.feesRevenue = totals.feesRevenue.plus(amounts.feesRevenue);
}

/** Books amounts on the mechanic rows (mechanic grouping) or on the period row (week/month grouping). */
function addToBuckets(
  buckets: ReportBuckets,
  order: ReportOrder,
  laborByMechanic: Map<string, Prisma.Decimal>,
  period: string,
  amounts: InvoiceAmounts,
  totalNet: Prisma.Decimal,
  orderDelta: number,
): void {
  if (buckets.query.groupBy === 'mechanic') {
    addInvoiceToMechanics(
      buckets,
      order,
      laborByMechanic,
      period,
      amounts,
      totalNet,
      orderDelta,
    );
    return;
  }
  const accumulator = buckets.periods.get(period);
  if (accumulator)
    addInvoiceAmounts(accumulator, amounts, totalNet, orderDelta);
}

function addInvoices(
  buckets: ReportBuckets,
  invoices: ReportInvoice[],
  creditNotes: ReportCreditNote[],
): InvoiceTotals {
  const fullCredits = fullCreditDates(invoices, creditNotes);
  const totals: InvoiceTotals = {
    orderIds: new Set<string>(),
    creditedNet: new Prisma.Decimal(0),
    soldHours: new Prisma.Decimal(0),
    laborRevenue: new Prisma.Decimal(0),
    partsRevenue: new Prisma.Decimal(0),
    feesRevenue: new Prisma.Decimal(0),
  };
  for (const invoice of invoices) {
    const order = invoice.workshop_order;
    if (!order) continue;
    const period = periodForInstant(buckets, invoice.date);
    const fullCreditDate = fullCredits.get(invoice.id);
    // Fully credited by the end of the range: no order. In the invoice's own bucket
    // it is netted out; in an earlier bucket the order stays, the credit bucket gets none.
    if (!fullCreditDate) totals.orderIds.add(order.id);
    const orderDelta =
      fullCreditDate && periodForDate(buckets.query, fullCreditDate) === period
        ? 0
        : 1;
    const laborByMechanic = laborHoursByMechanic(buckets, order);
    const amounts = invoiceAmounts(
      invoice.items,
      order.tasks,
      invoice.total_net,
    );
    addAmountsToTotals(totals, amounts);
    addToBuckets(
      buckets,
      order,
      laborByMechanic,
      period,
      amounts,
      invoice.total_net,
      orderDelta,
    );
  }
  return totals;
}

function negateAmounts(amounts: InvoiceAmounts): InvoiceAmounts {
  return {
    soldHours: amounts.soldHours.neg(),
    laborRevenue: amounts.laborRevenue.neg(),
    partsRevenue: amounts.partsRevenue.neg(),
    feesRevenue: amounts.feesRevenue.neg(),
  };
}

/** Credited amounts per line, classified like the original invoice line (labor quantity = sold hours). */
function creditNoteAmounts(credit: ReportCreditNote): InvoiceAmounts {
  const order = credit.original_invoice.workshop_order;
  const index = indexLineTypes(order?.tasks ?? []);
  const originals = new Map(
    credit.original_invoice.items.map((item) => [item.id, item]),
  );
  const amounts = emptyAmounts();
  for (const item of credit.items) {
    const original = originals.get(item.original_invoice_item_id);
    if (!original) continue;
    const net = new Prisma.Decimal(
      (item.snapshot as { net?: string | number } | null)?.net ?? 0,
    );
    addLine(amounts, invoiceLineType(original, index), net, item.quantity);
  }
  return scaleToDocumentNet(amounts, credit.total_net);
}

/** Date (ISO) on which the finalized credits of an invoice first reach its net, per invoice id. */
function fullCreditDates(
  invoices: ReportInvoice[],
  creditNotes: ReportCreditNote[],
): Map<string, string> {
  const invoiceNet = new Map(
    invoices.map((invoice) => [invoice.id, invoice.total_net]),
  );
  const byInvoice = new Map<string, ReportCreditNote[]>();
  for (const credit of creditNotes) {
    const id = credit.original_invoice.id;
    if (!invoiceNet.has(id)) continue;
    byInvoice.set(id, [...(byInvoice.get(id) ?? []), credit]);
  }
  const result = new Map<string, string>();
  for (const [id, credits] of byInvoice) {
    const net = invoiceNet.get(id) as Prisma.Decimal;
    if (!net.gt(0)) continue;
    let credited = new Prisma.Decimal(0);
    for (const credit of [...credits].sort(
      (left, right) => left.date.getTime() - right.date.getTime(),
    )) {
      credited = credited.plus(credit.total_net);
      if (credited.gte(net)) {
        result.set(id, toIsoDate(credit.date));
        break;
      }
    }
  }
  return result;
}

/**
 * Nets finalized credit notes (by credit date) against the report: amounts are subtracted
 * in the period of the credit date. Order counts are handled in addInvoices.
 */
function addCreditNotes(
  buckets: ReportBuckets,
  creditNotes: ReportCreditNote[],
  totals: InvoiceTotals,
): void {
  for (const credit of creditNotes) {
    const order = credit.original_invoice.workshop_order;
    if (!order) continue;
    const period = periodForDate(buckets.query, toIsoDate(credit.date));
    const amounts = negateAmounts(creditNoteAmounts(credit));
    const totalNet = credit.total_net.neg();
    addAmountsToTotals(totals, amounts);
    totals.creditedNet = totals.creditedNet.plus(totalNet);
    addToBuckets(
      buckets,
      order,
      laborHoursByMechanic(buckets, order),
      period,
      amounts,
      totalNet,
      0,
    );
  }
}

function hasUnassignedShare(accumulator: MetricAccumulator): boolean {
  return (
    accumulator.closedOrders !== 0 ||
    !accumulator.soldHours.isZero() ||
    !accumulator.revenue.isZero()
  );
}

function reportEntries(buckets: ReportBuckets): MetricAccumulator[] {
  if (buckets.query.groupBy !== 'mechanic') {
    return [...buckets.periods.values()];
  }
  const cells = [...buckets.mechanicPeriods.values()];
  const mechanics = [...buckets.mechanics.entries()]
    .filter(([employeeId]) => buckets.reportMechanicIds.has(employeeId))
    .flatMap(([employeeId, accumulator]) =>
      periodUnit(buckets.query)
        ? cells
            .filter((cell) => cell.mechanicId === employeeId)
            .sort((left, right) => left.period.localeCompare(right.period))
        : [accumulator],
    );
  const unassigned = periodUnit(buckets.query)
    ? [...buckets.unassignedPeriods.values()].sort((left, right) =>
        left.period.localeCompare(right.period),
      )
    : [buckets.unassigned];
  return [...mechanics, ...unassigned.filter(hasUnassignedShare)];
}

/** Sums the rows, then takes sold hours, revenue and orders from all invoices (unassigned work included). */
function totalRow(
  query: WorkshopKpiReportQueryDto,
  entries: MetricAccumulator[],
  invoiceTotals: InvoiceTotals,
  invoices: ReportInvoice[],
): WorkshopKpiReportRowDto {
  const totals = entries.reduce(
    (total, row) => {
      total.availableMinutes += row.availableMinutes;
      total.attendedMinutes += row.attendedMinutes;
      total.productiveAttendedMinutes += row.productiveAttendedMinutes;
      total.productiveClockedHours = total.productiveClockedHours.plus(
        row.productiveClockedHours,
      );
      total.missingAttendanceDays += row.missingAttendanceDays;
      total.clockedHours = total.clockedHours.plus(row.clockedHours);
      total.soldHours = total.soldHours.plus(row.soldHours);
      total.laborRevenue = total.laborRevenue.plus(row.laborRevenue);
      total.partsRevenue = total.partsRevenue.plus(row.partsRevenue);
      total.feesRevenue = total.feesRevenue.plus(row.feesRevenue);
      total.revenue = total.revenue.plus(row.revenue);
      total.closedOrders += row.closedOrders;
      total.openEntries += row.openEntries;
      return total;
    },
    createAccumulator('total', rangeLabel(query), null, null),
  );
  const orderCount = invoiceTotals.orderIds.size;
  const totalInvoiceRevenue = invoices.reduce(
    (total, invoice) => total.plus(invoice.total_net),
    invoiceTotals.creditedNet,
  );
  const totalRates = hourlyRates(
    invoiceTotals.laborRevenue,
    invoiceTotals.soldHours,
    totals.clockedHours,
  );
  return {
    ...rowFromAccumulator(totals, query),
    closed_orders: orderCount,
    sold_hours: invoiceTotals.soldHours.toFixed(2),
    productivity_percent:
      calculateProductivity(
        invoiceTotals.soldHours,
        totals.clockedHours,
      )?.toFixed(2) ?? null,
    labor_net_revenue: invoiceTotals.laborRevenue.toFixed(2),
    parts_net_revenue: invoiceTotals.partsRevenue.toFixed(2),
    effective_hourly_rate: totalRates.effective,
    revenue_per_clocked_hour: totalRates.perClocked,
    fees_net_revenue: invoiceTotals.feesRevenue.toFixed(2),
    average_net_revenue_per_order: orderCount
      ? totalInvoiceRevenue.dividedBy(orderCount).toFixed(2)
      : null,
  };
}

@Injectable()
export class WorkshopKpiReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * `mechanicDetail` is decided by the caller's permission (route table): without it the report keeps totals
   * and period rows but carries no per-employee rows, names or running time entries.
   */
  async getReport(
    query: WorkshopKpiReportQueryDto,
    options: { mechanicDetail: boolean },
  ): Promise<WorkshopKpiReportResponseDto> {
    const { tenantId, site } = await this.authorizeReportSite(query);
    const dates = enumerateDates(query.from, query.to);
    const asOf = siteAsOf(new Date(), site.timezone);
    const effectiveTo = effectiveEndDate(query.to, asOf.date);
    const availableDates = dates.filter((date) => date <= effectiveTo);
    const rangeStart = localDateStartUtc(query.from, site.timezone);
    const rangeEnd = localDateStartUtc(this.nextDate(query.to), site.timezone);
    // Time-clock data is HR data (hr.attendance.read, ADMINS): other report readers get null attendance figures.
    const canReadAttendance = canReadBoardAttendance(
      this.tenantContext.getAuthenticatedUser()?.role,
    );
    const data = await this.loadReportData(
      tenantId,
      query,
      rangeStart,
      rangeEnd,
      canReadAttendance,
    );

    const buckets = createBuckets(
      query,
      site.timezone,
      data.employees,
      data.productivity,
      dates,
    );
    const employeesMissingSite = addAvailableMinutes(
      buckets,
      data,
      availableDates,
      canReadAttendance
        ? buildAttendanceIndex(
            data.attendanceEvents,
            site.timezone,
            new Date(),
            { from: query.from, to: query.to },
          )
        : null,
      lastClockedDatesByEmployee(
        data.closedEntries,
        rangeStart,
        rangeEnd,
        site.timezone,
      ),
      asOf,
    );
    addClockedHours(
      buckets,
      data.closedEntries as ClosedLaborEntry[],
      rangeStart,
      rangeEnd,
    );
    const openLaborEntries = collectOpenEntries(
      data.openEntries,
      rangeStart,
      (entry, counted) => {
        const mechanic = buckets.mechanics.get(entry.employee_id);
        if (!mechanic) return undefined;
        buckets.reportMechanicIds.add(entry.employee_id);
        const period = periodForInstant(buckets, counted);
        const accumulator = bucketFor(buckets, entry.employee_id, period);
        return (
          accumulator && {
            mechanicName: mechanic.mechanicName,
            period,
            accumulator,
          }
        );
      },
    );
    const invoiceTotals = addInvoices(buckets, data.invoices, data.creditNotes);
    addCreditNotes(buckets, data.creditNotes, invoiceTotals);
    const entries = reportEntries(buckets);
    const partsTurnover = await this.getPartsTurnover(
      tenantId,
      query.siteId,
      query.from,
      query.to,
      site.timezone,
      rangeStart,
      rangeEnd,
    );
    const unbilled = loadUnbilledWork(this.prisma, tenantId, query, rangeEnd);

    return {
      data: (options.mechanicDetail || query.groupBy !== 'mechanic'
        ? entries
        : []
      ).map((entry) =>
        withAttendanceAccess(
          rowFromAccumulator(entry, query),
          canReadAttendance && tracksAttendance(entry),
        ),
      ),
      meta: {
        from: query.from,
        to: query.to,
        effective_to: effectiveTo,
        effective_at: formatAsOf(asOf),
        timezone: site.timezone,
        groupBy: query.groupBy,
        ...(query.groupBy === 'mechanic' && periodUnit(query)
          ? { period: periodUnit(query) as string }
          : {}),
        unassigned_mechanic_count: employeesMissingSite.size,
        unassigned_mechanics: options.mechanicDetail
          ? unassignedMechanics(data.employees, employeesMissingSite)
          : [],
        unassigned_orders: [...buckets.unassignedOrders.entries()].map(
          ([id, orderNumber]) => ({ id, order_number: orderNumber }),
        ),
      },
      totals: withAttendanceAccess(
        totalRow(query, entries, invoiceTotals, data.invoices),
        canReadAttendance,
      ),
      parts_turnover: partsTurnover,
      throughput: await loadThroughput(this.prisma, tenantId, query, site),
      unbilled_work: await unbilled,
      open_labor_entries: options.mechanicDetail ? openLaborEntries : [],
    };
  }

  private async authorizeReportSite(query: WorkshopKpiReportQueryDto) {
    if (query.from > query.to) {
      throw new BadRequestException('from must be on or before to');
    }
    const reportDays =
      (Date.parse(query.to) - Date.parse(query.from)) / 86_400_000 + 1;
    if (reportDays > MAX_REPORT_DAYS) {
      throw new BadRequestException(
        `Workshop KPI report range cannot exceed ${MAX_REPORT_DAYS} calendar days`,
      );
    }
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    if (!authorizedSiteIds.includes(query.siteId)) {
      throw new NotFoundException('Workshop KPI report site not found');
    }
    const site = await this.prisma.site.findFirst({
      where: { id: query.siteId, tenant_id: tenantId, is_active: true },
      select: { id: true, timezone: true },
    });
    if (!site) {
      throw new NotFoundException('Workshop KPI report site not found');
    }
    return { tenantId, site };
  }

  private async loadReportData(
    tenantId: string,
    query: WorkshopKpiReportQueryDto,
    rangeStart: Date,
    rangeEnd: Date,
    canReadAttendance: boolean,
  ) {
    const [
      employees,
      schedules,
      leaveRequests,
      holidays,
      closedEntries,
      openEntries,
      invoices,
      creditNotes,
      attendanceEvents,
      productivity,
    ] = await Promise.all([
      this.prisma.employee.findMany({
        where: { tenant_id: tenantId },
        select: { id: true, name: true, is_active: true, role: true },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.employeeWorkSchedule.findMany({
        where: {
          tenant_id: tenantId,
        },
        include: { days: { where: { tenant_id: tenantId } } },
        orderBy: [{ employee_id: 'asc' }, { effective_from: 'asc' }],
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          tenant_id: tenantId,
          status: 'BOOKED',
          start_on: { lte: dateOnly(query.to) },
          end_on: { gte: dateOnly(query.from) },
        },
        select: {
          employee_id: true,
          start_on: true,
          end_on: true,
          minutes_charged: true,
        },
      }),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: query.siteId },
        select: { observed_on: true, repeats_annually: true, is_closed: true },
      }),
      this.prisma.laborEntry.findMany({
        where: {
          tenant_id: tenantId,
          started_at: { lt: rangeEnd },
          ended_at: { not: null, gt: rangeStart },
          workshop_task: {
            tenant_id: tenantId,
            workshop_order: { tenant_id: tenantId, site_id: query.siteId },
          },
        },
        select: { employee_id: true, started_at: true, ended_at: true },
      }),
      this.prisma.laborEntry.findMany(
        openEntriesQuery(tenantId, query.siteId, rangeEnd),
      ),
      this.prisma.invoice.findMany({
        where: {
          tenant_id: tenantId,
          site_id: query.siteId,
          status: { in: FINAL_INVOICE_STATUSES },
          date: { gte: rangeStart, lt: rangeEnd },
          workshop_order_id: { not: null },
          workshop_order: {
            is: { tenant_id: tenantId, site_id: query.siteId },
          },
        },
        select: {
          id: true,
          date: true,
          total_net: true,
          workshop_order: workshopOrderSelect(tenantId),
          items: {
            where: { tenant_id: tenantId },
            select: invoiceItemSelect,
          },
        },
      }),
      this.prisma.creditNote.findMany({
        where: {
          tenant_id: tenantId,
          site_id: query.siteId,
          status: CreditNoteStatus.FINALIZED,
          date: { gte: rangeStart, lt: rangeEnd },
          original_invoice: {
            is: {
              tenant_id: tenantId,
              site_id: query.siteId,
              workshop_order_id: { not: null },
              workshop_order: {
                is: { tenant_id: tenantId, site_id: query.siteId },
              },
            },
          },
        },
        select: {
          id: true,
          date: true,
          total_net: true,
          original_invoice: {
            select: {
              id: true,
              total_net: true,
              workshop_order: workshopOrderSelect(tenantId),
              items: {
                where: { tenant_id: tenantId },
                select: { id: true, ...invoiceItemSelect },
              },
            },
          },
          items: {
            where: { tenant_id: tenantId },
            select: {
              original_invoice_item_id: true,
              quantity: true,
              snapshot: true,
            },
          },
        },
      }),
      canReadAttendance
        ? loadKpiAttendanceEvents(this.prisma, tenantId, rangeStart, rangeEnd)
        : Promise.resolve([] as KpiAttendanceEvent[]),
      findProductivityRecords(this.prisma, tenantId),
    ]);
    return {
      employees,
      schedules,
      leaveRequests,
      holidays,
      closedEntries,
      openEntries,
      invoices,
      creditNotes,
      attendanceEvents,
      productivity,
    };
  }

  private async getPartsTurnover(
    tenantId: string,
    siteId: string,
    from: string,
    to: string,
    timeZone: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<WorkshopKpiReportResponseDto['parts_turnover']> {
    const transactions = await this.prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        createdAt: { lt: rangeEnd },
      },
      select: {
        item_id: true,
        location_id: true,
        quantity: true,
        type: true,
        cost_basis: true,
        createdAt: true,
        seq: true,
        reference_id: true,
        movement_group_id: true,
        reversal_of_transaction_id: true,
      },
      orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
    });
    const itemIds = [
      ...new Set(transactions.map((transaction) => transaction.item_id)),
    ];
    const catalogItems = await this.prisma.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: itemIds } },
      select: { id: true, sku: true, name: true },
    });
    const catalogById = new Map(catalogItems.map((item) => [item.id, item]));
    // Historical valuation uses ledger cost snapshots, not today's catalog cost.
    const dates = enumerateDates(from, to);
    const balances = new Map<string, InventoryBalance>();
    let transactionIndex = 0;
    const { workshopIssuedCost, counterIssuedCost, issuesByItem } =
      summarizeIssues(transactions, rangeStart, rangeEnd);
    const lastReceiptByItem = new Map<string, Date>();
    const internalTransferKeys = collectInternalTransferKeys(transactions);
    for (const transaction of transactions) {
      if (isRealReceipt(transaction, internalTransferKeys)) {
        // Transactions are ordered ascending, so the last write is the latest receipt.
        lastReceiptByItem.set(transaction.item_id, transaction.createdAt);
      }
    }

    const dailyValues: Prisma.Decimal[] = [];
    let closingUnvaluedItemCount = 0;
    let hasUnvaluedDailyStock = false;
    for (const date of dates) {
      const nextDay = this.nextDate(date);
      const dayEnd = localDateStartUtc(nextDay, timeZone);
      while (
        transactionIndex < transactions.length &&
        transactions[transactionIndex].createdAt < dayEnd
      ) {
        const transaction = transactions[transactionIndex];
        const key = `${transaction.item_id}:${transaction.location_id}`;
        const balance = balances.get(key) ?? {
          quantity: new Prisma.Decimal(0),
          stockValue: new Prisma.Decimal(0),
          unvaluedQuantity: new Prisma.Decimal(0),
        };
        balance.quantity = balance.quantity.plus(transaction.quantity);
        if (transaction.cost_basis === null) {
          balance.unvaluedQuantity = balance.unvaluedQuantity.plus(
            transaction.quantity,
          );
        } else {
          balance.stockValue = balance.stockValue.plus(
            transaction.quantity.mul(transaction.cost_basis),
          );
        }
        balances.set(key, balance);
        transactionIndex += 1;
      }

      let dailyValue = new Prisma.Decimal(0);
      const unvaluedItems = new Set<string>();
      for (const [balanceKey, balance] of balances) {
        if (balance.quantity.lte(0)) continue;
        const itemId = balanceKey.slice(0, balanceKey.indexOf(':'));
        if (balance.unvaluedQuantity.gt(0)) {
          unvaluedItems.add(itemId);
        }
        dailyValue = dailyValue.plus(balance.stockValue);
      }
      dailyValues.push(dailyValue);
      if (unvaluedItems.size > 0) hasUnvaluedDailyStock = true;
      if (date === to) closingUnvaluedItemCount = unvaluedItems.size;
    }

    const averageStockValue = hasUnvaluedDailyStock
      ? null
      : averageDailyStockValue(dailyValues);
    const stockByItem = new Map<
      string,
      {
        quantity: Prisma.Decimal;
        stockValue: Prisma.Decimal;
        unvalued: boolean;
      }
    >();
    for (const [balanceKey, balance] of balances) {
      if (balance.quantity.lte(0)) continue;
      const itemId = balanceKey.slice(0, balanceKey.indexOf(':'));
      const value = stockByItem.get(itemId) ?? {
        quantity: new Prisma.Decimal(0),
        stockValue: new Prisma.Decimal(0),
        unvalued: false,
      };
      value.quantity = value.quantity.plus(balance.quantity);
      value.unvalued ||= balance.unvaluedQuantity.gt(0);
      value.stockValue = value.stockValue.plus(balance.stockValue);
      stockByItem.set(itemId, value);
    }
    const cutoffDate = dateOnly(to);
    cutoffDate.setUTCDate(cutoffDate.getUTCDate() - DEFAULT_SLOW_MOVER_DAYS);
    const cutoff = localDateStartUtc(toIsoDate(cutoffDate), timeZone);
    const slowMovers = [...stockByItem.entries()]
      .filter(([itemId]) => {
        const lastIssue = issuesByItem.get(itemId);
        const lastReceipt = lastReceiptByItem.get(itemId);
        // Only stock that has been on hand longer than the threshold counts.
        if (!lastReceipt || lastReceipt >= cutoff) return false;
        return !lastIssue || lastIssue < cutoff;
      })
      .map(([catalogItemId, stock]) => {
        const catalogItem = catalogById.get(catalogItemId);
        const lastReceipt = lastReceiptByItem.get(catalogItemId);
        if (!catalogItem || !lastReceipt) return null;
        const lastIssue = issuesByItem.get(catalogItemId);
        const age = lastIssue
          ? Math.floor(
              (dateOnly(to).getTime() -
                dateOnly(localDateForInstant(lastIssue, timeZone)).getTime()) /
                86_400_000,
            )
          : null;
        return {
          catalog_item_id: catalogItemId,
          sku: catalogItem.sku,
          name: catalogItem.name,
          quantity_on_hand: stock.quantity.toFixed(3),
          stock_value: stock.unvalued ? null : stock.stockValue.toFixed(2),
          days_since_last_issue: age,
          last_receipt_date: localDateForInstant(lastReceipt, timeZone),
          sort_value: stock.unvalued
            ? new Prisma.Decimal(-1)
            : stock.stockValue,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((left, right) => right.sort_value.comparedTo(left.sort_value))
      .slice(0, SLOW_MOVER_LIMIT)
      .map((row) => ({
        catalog_item_id: row.catalog_item_id,
        sku: row.sku,
        name: row.name,
        quantity_on_hand: row.quantity_on_hand,
        stock_value: row.stock_value,
        days_since_last_issue: row.days_since_last_issue,
        last_receipt_date: row.last_receipt_date,
      }));

    const issuedCost = workshopIssuedCost.plus(counterIssuedCost);
    return {
      issued_cost: issuedCost.toFixed(2),
      workshop_issued_cost: workshopIssuedCost.toFixed(2),
      counter_issued_cost: counterIssuedCost.toFixed(2),
      average_stock_value: averageStockValue?.toFixed(2) ?? null,
      turnover: averageStockValue
        ? (calculatePartsTurnover(issuedCost, averageStockValue)?.toFixed(2) ??
          null)
        : null,
      unvalued_stock_item_count: closingUnvaluedItemCount,
      slow_movers: slowMovers,
    };
  }

  private nextDate(isoDate: string): string {
    const date = dateOnly(isoDate);
    date.setUTCDate(date.getUTCDate() + 1);
    return toIsoDate(date);
  }
}
