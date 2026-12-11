import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditNoteStatus,
  EmployeeRole,
  InvoiceStatus,
  Prisma,
  TransactionType,
  WorkshopLineItemType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { expectedMinutesForScheduleDay } from '../hr/hr-work-schedule.time.js';
import { EFFECTIVE_ATTENDANCE_WHERE } from '../hr/hr-attendance-sequence.js';
import {
  attendanceForDay,
  buildAttendanceIndex,
  type KpiAttendanceIndex,
} from './workshop-kpi-attendance.js';
import {
  averageDailyStockValue,
  calculateAvailableHours,
  calculatePartsTurnover,
  calculateProductivity,
  calculateUtilisation,
  localDateStartUtc,
  localDateForInstant,
  reportPeriodKey,
  splitLaborIntervalByPeriod,
} from './workshop-kpi-reports.math.js';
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
type LedgerTransactionForReceipts = {
  item_id: string;
  quantity: Prisma.Decimal;
  type: TransactionType;
  reference_id: string | null;
  movement_group_id: string | null;
  reversal_of_transaction_id: string | null;
};

function transferKeys(transaction: LedgerTransactionForReceipts): string[] {
  return [transaction.reference_id, transaction.movement_group_id]
    .filter((id): id is string => typeof id === 'string')
    .map((id) => `${transaction.item_id}:${id}`);
}

/** TRANSFER_OUT bookings of this site: their TRANSFER_IN twin is an internal move. */
function collectInternalTransferKeys(
  transactions: LedgerTransactionForReceipts[],
): Set<string> {
  const keys = new Set<string>();
  for (const transaction of transactions) {
    if (transaction.type === TransactionType.TRANSFER_OUT) {
      for (const key of transferKeys(transaction)) keys.add(key);
    }
  }
  return keys;
}

/**
 * Real stock receipts only: purchase receipts, opening balances and transfers
 * from another site. Bin moves, picks/releases, adjustments and reversals do
 * not make stock "new".
 */
function isRealReceipt(
  transaction: LedgerTransactionForReceipts,
  internalTransferKeys: Set<string>,
): boolean {
  if (!transaction.quantity.gt(0) || transaction.reversal_of_transaction_id) {
    return false;
  }
  if (
    transaction.type === TransactionType.PURCHASE_RECEIPT ||
    transaction.type === TransactionType.INITIAL_BALANCE
  ) {
    return true;
  }
  return (
    transaction.type === TransactionType.TRANSFER_IN &&
    !transferKeys(transaction).some((key) => internalTransferKeys.has(key))
  );
}

type MetricAccumulator = {
  key: string;
  period: string;
  mechanicId: string | null;
  mechanicName: string | null;
  mechanicInactive: boolean;
  availableMinutes: number;
  attendedMinutes: number;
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

type ScheduleRecord = {
  employee_id: string;
  site_id: string | null;
  effective_from: Date;
  days: Array<{
    weekday: number;
    is_working: boolean;
    start_time: string | null;
    end_time: string | null;
    break_minutes: number;
  }>;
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

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Availability never counts days after today (site time zone). */
function effectiveEndDate(to: string, today: string): string {
  return to > today ? today : to;
}

function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  for (
    let current = start;
    current <= end;
    current.setUTCDate(current.getUTCDate() + 1)
  ) {
    dates.push(toIsoDate(current));
  }
  return dates;
}

function dateOnly(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function weekdayForDate(isoDate: string): number {
  const weekday = dateOnly(isoDate).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function isHolidayClosed(
  isoDate: string,
  holidays: Array<{
    observed_on: Date;
    repeats_annually: boolean;
    is_closed: boolean;
  }>,
): boolean {
  const [year, month, day] = isoDate.split('-').map(Number);
  const holiday = holidays.find((candidate) => {
    const monthMatches = candidate.observed_on.getUTCMonth() + 1 === month;
    const dayMatches = candidate.observed_on.getUTCDate() === day;
    if (!monthMatches || !dayMatches) return false;
    if (!candidate.repeats_annually) {
      return candidate.observed_on.getUTCFullYear() === year;
    }
    return !(month === 2 && day === 29 && !isLeapYear(year));
  });
  return holiday?.is_closed ?? false;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function leaveMinutesByEmployeeDate(
  leaveRequests: Array<{
    employee_id: string;
    start_on: Date;
    end_on: Date;
    minutes_charged: number;
  }>,
  schedules: ScheduleRecord[],
): Map<string, number> {
  const allocations = new Map<string, number>();
  for (const leave of leaveRequests) {
    const days = enumerateDates(
      toIsoDate(leave.start_on),
      toIsoDate(leave.end_on),
    )
      .map((date) => {
        const schedule = resolveSchedule(schedules, leave.employee_id, date);
        const scheduleDay = schedule?.days.find(
          (day) => day.weekday === weekdayForDate(date),
        );
        return {
          date,
          siteId: schedule?.site_id,
          minutes: scheduleDay ? expectedMinutesForScheduleDay(scheduleDay) : 0,
        };
      })
      .filter(
        (day) =>
          day.minutes > 0 && day.siteId !== null && day.siteId !== undefined,
      );
    const totalScheduledMinutes = days.reduce(
      (total, day) => total + day.minutes,
      0,
    );
    if (totalScheduledMinutes === 0) continue;
    for (const day of days) {
      const minutes = Math.min(
        day.minutes,
        (leave.minutes_charged * day.minutes) / totalScheduledMinutes,
      );
      const key = `${leave.employee_id}:${day.siteId}:${day.date}`;
      allocations.set(key, (allocations.get(key) ?? 0) + minutes);
    }
  }
  return allocations;
}

function resolveSchedule(
  schedules: ScheduleRecord[],
  employeeId: string,
  date: string,
) {
  const dateValue = dateOnly(date).getTime();
  let resolved: ScheduleRecord | undefined;
  for (const schedule of schedules) {
    if (schedule.employee_id !== employeeId) continue;
    if (schedule.effective_from.getTime() > dateValue) break;
    resolved = schedule;
  }
  return resolved;
}

const UNASSIGNED_ROW_KEY = 'unassigned';

function createAccumulator(
  key: string,
  period: string,
  mechanicId: string | null,
  mechanicName: string | null,
  mechanicInactive = false,
): MetricAccumulator {
  return {
    key,
    period,
    mechanicId,
    mechanicName,
    mechanicInactive,
    availableMinutes: 0,
    attendedMinutes: 0,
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
  const rate = (hours: Prisma.Decimal): string | null =>
    hours.greaterThan(0) ? laborRevenue.dividedBy(hours).toFixed(2) : null;
  return { effective: rate(soldHours), perClocked: rate(clockedHours) };
}

function rowFromAccumulator(value: MetricAccumulator): WorkshopKpiReportRowDto {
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
    mechanic_id: value.mechanicId,
    mechanic_name: value.mechanicName,
    mechanic_inactive: value.mechanicInactive,
    available_hours: availableHours.toFixed(2),
    attended_hours: attendedHours.toFixed(2),
    clocked_hours: value.clockedHours.toFixed(2),
    sold_hours: value.soldHours.toFixed(2),
    labor_net_revenue: value.laborRevenue.toFixed(2),
    parts_net_revenue: value.partsRevenue.toFixed(2),
    fees_net_revenue: value.feesRevenue.toFixed(2),
    utilisation_percent:
      calculateUtilisation(value.clockedHours, availableHours)?.toFixed(2) ??
      null,
    presence_utilisation_percent:
      calculateUtilisation(value.clockedHours, attendedHours)?.toFixed(2) ??
      null,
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

function addHours(target: MetricAccumulator, hours: Prisma.Decimal): void {
  target.clockedHours = target.clockedHours.plus(hours);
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

function periodForDate(
  query: WorkshopKpiReportQueryDto,
  isoDate: string,
): string {
  return query.groupBy === 'mechanic'
    ? rangeLabel(query)
    : reportPeriodKey(isoDate, query.groupBy);
}

function periodForInstant(buckets: ReportBuckets, instant: Date): string {
  const { query } = buckets;
  return query.groupBy === 'mechanic'
    ? rangeLabel(query)
    : reportPeriodKey(
        localDateForInstant(instant, buckets.timezone),
        query.groupBy,
      );
}

function createBuckets(
  query: WorkshopKpiReportQueryDto,
  timezone: string,
  employees: ReportData['employees'],
  dates: string[],
): ReportBuckets {
  const periodKeys = [
    ...new Set(dates.map((date) => periodForDate(query, date))),
  ];
  return {
    query,
    timezone,
    mechanics: new Map(
      employees.map((employee) => [
        employee.id,
        createAccumulator(
          employee.id,
          rangeLabel(query),
          employee.id,
          employee.name,
          !employee.is_active,
        ),
      ]),
    ),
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

function bucketFor(
  buckets: ReportBuckets,
  employeeId: string,
  period: string,
): MetricAccumulator | undefined {
  return buckets.query.groupBy === 'mechanic'
    ? buckets.mechanics.get(employeeId)
    : buckets.periods.get(period);
}

function availableMinutesOnDate(
  employeeName: string,
  schedule: ScheduleRecord,
  date: string,
  leaveMinutes: number | undefined,
  holidays: ReportData['holidays'],
): number {
  const scheduleDay = schedule.days.find(
    (day) => day.weekday === weekdayForDate(date),
  );
  if (!scheduleDay) {
    throw new BadRequestException(
      `Work schedule for ${employeeName} is missing weekday data`,
    );
  }
  const available = calculateAvailableHours([
    {
      scheduledMinutes: expectedMinutesForScheduleDay(scheduleDay),
      approvedLeaveMinutes: Math.round(leaveMinutes ?? 0),
      workshopClosed: isHolidayClosed(date, holidays),
    },
  ]);
  return Number(available.mul(60).toFixed(0));
}

function addAttendance(
  accumulator: MetricAccumulator,
  attendance: KpiAttendanceIndex,
  employeeId: string,
  date: string,
  availableMinutes: number,
  leaveMinutes: number | undefined,
): void {
  const day = attendanceForDay(
    attendance,
    employeeId,
    date,
    availableMinutes,
    leaveMinutes,
  );
  accumulator.attendedMinutes += day.attendedMinutes;
  accumulator.missingAttendanceDays += day.missing ? 1 : 0;
}

/** Adds scheduled availability for active mechanics at the site; returns mechanics without a site on some day. */
function addAvailableMinutes(
  buckets: ReportBuckets,
  data: Pick<
    ReportData,
    'employees' | 'schedules' | 'leaveRequests' | 'holidays'
  >,
  dates: string[],
  attendance: KpiAttendanceIndex,
): Set<string> {
  const siteId = buckets.query.siteId;
  const leaveAllocations = leaveMinutesByEmployeeDate(
    data.leaveRequests,
    data.schedules,
  );
  const employeesMissingSite = new Set<string>();
  for (const employee of data.employees) {
    // Inactive mechanics have no target hours; they appear only via bookings/revenue.
    if (!employee.is_active) continue;
    for (const date of dates) {
      const schedule = resolveSchedule(data.schedules, employee.id, date);
      if (!schedule || !schedule.site_id) {
        employeesMissingSite.add(employee.id);
        continue;
      }
      if (schedule.site_id !== siteId) continue;
      buckets.reportMechanicIds.add(employee.id);
      const leaveMinutes = leaveAllocations.get(
        `${employee.id}:${siteId}:${date}`,
      );
      const minutes = availableMinutesOnDate(
        employee.name,
        schedule,
        date,
        leaveMinutes,
        data.holidays,
      );
      const accumulator = bucketFor(
        buckets,
        employee.id,
        periodForDate(buckets.query, date),
      );
      if (!accumulator) continue;
      accumulator.availableMinutes += minutes;
      addAttendance(
        accumulator,
        attendance,
        employee.id,
        date,
        minutes,
        leaveMinutes,
      );
    }
  }
  return employeesMissingSite;
}

function clockedSplits(
  buckets: ReportBuckets,
  start: Date,
  end: Date,
): Array<{ period: string; hours: Prisma.Decimal }> {
  const { query } = buckets;
  if (query.groupBy === 'mechanic') {
    const minutes = (end.getTime() - start.getTime()) / 60_000;
    return [
      {
        period: rangeLabel(query),
        hours: new Prisma.Decimal(minutes).dividedBy(60),
      },
    ];
  }
  return splitLaborIntervalByPeriod(
    start,
    end,
    buckets.timezone,
    query.groupBy,
  );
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
    for (const split of clockedSplits(buckets, clippedStart, clippedEnd)) {
      const accumulator = bucketFor(buckets, entry.employee_id, split.period);
      if (accumulator) addHours(accumulator, split.hours);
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
      buckets.unassigned,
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
    totals.soldHours = totals.soldHours.plus(amounts.soldHours);
    totals.laborRevenue = totals.laborRevenue.plus(amounts.laborRevenue);
    totals.partsRevenue = totals.partsRevenue.plus(amounts.partsRevenue);
    totals.feesRevenue = totals.feesRevenue.plus(amounts.feesRevenue);
    if (buckets.query.groupBy === 'mechanic') {
      addInvoiceToMechanics(
        buckets,
        order,
        laborByMechanic,
        period,
        amounts,
        invoice.total_net,
        orderDelta,
      );
    } else {
      const accumulator = buckets.periods.get(period);
      if (accumulator)
        addInvoiceAmounts(accumulator, amounts, invoice.total_net, orderDelta);
    }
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
    totals.soldHours = totals.soldHours.plus(amounts.soldHours);
    totals.laborRevenue = totals.laborRevenue.plus(amounts.laborRevenue);
    totals.partsRevenue = totals.partsRevenue.plus(amounts.partsRevenue);
    totals.feesRevenue = totals.feesRevenue.plus(amounts.feesRevenue);
    totals.creditedNet = totals.creditedNet.plus(totalNet);
    if (buckets.query.groupBy === 'mechanic') {
      addInvoiceToMechanics(
        buckets,
        order,
        laborHoursByMechanic(buckets, order),
        period,
        amounts,
        totalNet,
        0,
      );
    } else {
      const accumulator = buckets.periods.get(period);
      if (accumulator) addInvoiceAmounts(accumulator, amounts, totalNet, 0);
    }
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
  const mechanics = [...buckets.mechanics.entries()]
    .filter(([employeeId]) => buckets.reportMechanicIds.has(employeeId))
    .map(([, accumulator]) => accumulator);
  return hasUnassignedShare(buckets.unassigned)
    ? [...mechanics, buckets.unassigned]
    : mechanics;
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
    ...rowFromAccumulator(totals),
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

type IssueTransaction = {
  item_id: string;
  quantity: Prisma.Decimal;
  type: TransactionType;
  cost_basis: Prisma.Decimal | null;
  createdAt: Date;
};

/**
 * Issues are workshop consumption and counter sales; transfers and
 * adjustments are no issue.
 */
function summarizeIssues(
  transactions: IssueTransaction[],
  rangeStart: Date,
  rangeEnd: Date,
) {
  let workshopIssuedCost = new Prisma.Decimal(0);
  let counterIssuedCost = new Prisma.Decimal(0);
  const issuesByItem = new Map<string, Date>();
  for (const transaction of transactions) {
    const isWorkshop =
      transaction.type === TransactionType.WORKSHOP_CONSUMPTION;
    const isCounter = transaction.type === TransactionType.SALE_ISSUE;
    if (!(isWorkshop || isCounter) || !transaction.quantity.lt(0)) continue;
    const inRange =
      transaction.createdAt >= rangeStart && transaction.createdAt < rangeEnd;
    if (inRange && transaction.cost_basis) {
      const cost = transaction.quantity.abs().mul(transaction.cost_basis);
      if (isWorkshop) workshopIssuedCost = workshopIssuedCost.plus(cost);
      else counterIssuedCost = counterIssuedCost.plus(cost);
    }
    const latestIssue = issuesByItem.get(transaction.item_id);
    if (!latestIssue || transaction.createdAt > latestIssue) {
      issuesByItem.set(transaction.item_id, transaction.createdAt);
    }
  }
  return { workshopIssuedCost, counterIssuedCost, issuesByItem };
}

@Injectable()
export class WorkshopKpiReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async getReport(
    query: WorkshopKpiReportQueryDto,
  ): Promise<WorkshopKpiReportResponseDto> {
    const { tenantId, site } = await this.authorizeReportSite(query);
    const dates = enumerateDates(query.from, query.to);
    const effectiveTo = effectiveEndDate(
      query.to,
      localDateForInstant(new Date(), site.timezone),
    );
    const availableDates = dates.filter((date) => date <= effectiveTo);
    const rangeStart = localDateStartUtc(query.from, site.timezone);
    const rangeEnd = localDateStartUtc(this.nextDate(query.to), site.timezone);
    const data = await this.loadReportData(
      tenantId,
      query,
      rangeStart,
      rangeEnd,
    );

    const buckets = createBuckets(query, site.timezone, data.employees, dates);
    const employeesMissingSite = addAvailableMinutes(
      buckets,
      data,
      availableDates,
      buildAttendanceIndex(data.attendanceEvents, site.timezone, new Date()),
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

    return {
      data: entries.map(rowFromAccumulator),
      meta: {
        from: query.from,
        to: query.to,
        effective_to: effectiveTo,
        timezone: site.timezone,
        groupBy: query.groupBy,
        unassigned_mechanic_count: employeesMissingSite.size,
        unassigned_orders: [...buckets.unassignedOrders.entries()].map(
          ([id, orderNumber]) => ({ id, order_number: orderNumber }),
        ),
      },
      totals: totalRow(query, entries, invoiceTotals, data.invoices),
      parts_turnover: partsTurnover,
      open_labor_entries: openLaborEntries,
    };
  }

  private async authorizeReportSite(query: WorkshopKpiReportQueryDto) {
    const role = this.tenantContext.getAuthenticatedUser()?.role?.toUpperCase();
    if (!role || !['OWNER', 'ADMIN', 'SALES'].includes(role)) {
      throw new ForbiddenException(
        'Workshop KPI reports are not available for this role',
      );
    }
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
    ] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          tenant_id: tenantId,
          role: EmployeeRole.MECHANIC,
        },
        select: { id: true, name: true, is_active: true },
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
          date: { gte: dateOnly(query.from), lte: dateOnly(query.to) },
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
      this.prisma.attendanceEvent.findMany({
        where: {
          tenant_id: tenantId,
          employee: {
            is: { tenant_id: tenantId, role: EmployeeRole.MECHANIC },
          },
          occurred_at: { gte: rangeStart, lt: rangeEnd },
          ...EFFECTIVE_ATTENDANCE_WHERE,
        },
        select: { employee_id: true, type: true, occurred_at: true },
        orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
      }),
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
