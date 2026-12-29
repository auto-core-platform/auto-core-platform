import { Prisma, type BayKind } from '@prisma/client';
import type {
  WorkshopCapacityAbsentMechanicDto,
  WorkshopCapacityBayDto,
  WorkshopCapacityCellDto,
  WorkshopCapacityDayDto,
  WorkshopCapacityHoursSource,
  WorkshopCapacityOccupancyKind,
  WorkshopCapacityOpenOrdersDto,
  WorkshopCapacityOrderDto,
  WorkshopCapacityOrderStatus,
  WorkshopCapacityTotalsDto,
} from './dto/workshop-capacity.dto.js';
import {
  bookedHoursAhead,
  unoccupiedHoursAhead,
  type DayAhead,
} from './workshop-capacity.ahead.js';
import { isFinishedCapacityStatus } from './workshop-capacity.finished.js';
import {
  laborByMechanic,
  laborHoursOf,
  type MechanicTask,
} from './workshop-mechanic-hours.js';
import { breakMinutes, type EffectiveHours } from './workshop-planner.hours.js';
import {
  addIsoDays,
  formatLocalDate,
  isoMondayOnOrBefore,
  parseHhMm,
} from './workshop-planner.time.js';
import {
  occupiedHours,
  openSegments,
  type TimeWindow,
} from './workshop-planner.window.js';
import { laborLineHours } from '../common/labor/labor-line-hours.js';

export const CAPACITY_DAY_COUNT = 7;

export type CapacityOrderRow = {
  orderId: string;
  orderNumber: string;
  status: WorkshopCapacityOrderStatus;
  occupancyKind: WorkshopCapacityOccupancyKind;
  /** Null when the order has no bay yet. */
  bayId: string | null;
  /** Null when the order has no mechanic yet. */
  mechanicId: string | null;
  /** Site-local day the order's planned hours count against. */
  localDate: string;
  plate: string | null;
  /** Vehicle make and model; null when unknown. */
  vehicleLabel: string | null;
  /** Company name, else the person name; null without a customer. */
  customerName: string | null;
  mechanicName: string | null;
  /** Task titles in order, for the chip and its detail popover. */
  taskTitles: string[];
  /** Share of the order's labor hours that falls on `localDate`. */
  plannedLaborHours: Prisma.Decimal;
  /** POSITIONS = LABOR line items; APPOINTMENT = no positions, appointment window counted. */
  plannedHoursSource: WorkshopCapacityHoursSource;
  /** 1-based position among the days the order occupies. */
  dayIndex: number;
  /** Number of days the order occupies (1 for single-day orders). */
  dayCount: number;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  /** Window in which the booking check refuses other orders on the bay (see `withBayOccupancy`). */
  blocking?: TimeWindow;
  /** Site-local day of the planned start when the order was carried over to today. */
  carriedOverFrom: string | null;
  customerNotInformed?: boolean;
  /** When the order stands on its bay that day (see `withBayOccupancy`). */
  occupiedWindows?: TimeWindow[];
  /** Labor hours of that day beyond the standing time. */
  excessLaborHours?: Prisma.Decimal;
  /** Tasks with their LABOR positions, to split the row per mechanic (`splitRowsByMechanic`). */
  tasks?: CapacitySourceOrder['tasks'];
};

export type CapacityBayInput = {
  id: string;
  name: string;
  kind: BayKind;
  sortOrder: number;
  isActive: boolean;
};
export type CapacityDayInput = {
  date: string;
  hours: EffectiveHours;
  /** AUT-3837: set on today only. */
  ahead?: DayAhead;
  /** AUT-3837: upper bound of the site's free hours that day (today only). */
  freeCap?: Prisma.Decimal;
};

/** A capacity-relevant workshop order as read by the service (tenant- and site-filtered). */
export type CapacitySourceOrder = {
  id: string;
  order_number: string;
  status: string;
  bay_id: string | null;
  mechanic_id: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  /** AUT-4621: the customer has the car; it is no open car on the floor. */
  car_with_customer_since?: Date | null;
  /** Set while a moved appointment has not been told to the customer (AUT-2078). */
  reschedule_notice_from_start_at?: Date | null;
  vehicle: { plate: string | null; make?: string; model?: string };
  customer?: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
  mechanic?: { name: string } | null;
  /** AUT-2515: a verified online request that holds the bay (no order behind it). */
  onlineHold?: boolean;
  /** AUT-3827: site-local day a finished order was completed, when known. */
  completedOn?: string | null;
  /** LABOR line items only; the query filters the type. */
  tasks: (MechanicTask & { title?: string })[];
};

export type CapacityWindow = {
  timezone: string;
  /** Site-local date of "now". */
  today: string;
  dates: readonly string[];
  /** Opening hours of any site-local date (also days outside the week). */
  hoursFor: (date: string) => EffectiveHours;
};

export const ZERO = new Prisma.Decimal(0);

/** Mechanic staffing of one day: the hours the present mechanics can work. */
export type CapacityDayStaffing = {
  /** Net hours of the present mechanics (schedule minus break, leave removed). */
  hours: Prisma.Decimal;
  /** Mechanics of the site that day (also those off or away). */
  mechanicCount: number;
  /** Mechanics who work that day (not away, scheduled hours above zero). */
  presentMechanicCount: number;
  /** Names of mechanics on booked leave that day. */
  absentMechanicNames: string[];
  /** Mechanics on booked leave that day with their day part. */
  absentMechanics?: WorkshopCapacityAbsentMechanicDto[];
  /** AUT-3837: hours the mechanics have left (today only). */
  hoursLeft?: Prisma.Decimal;
  /** AUT-3835: open leave requests that would cost hours, and how many. */
  pendingLeave?: { count: number; hours: Prisma.Decimal };
};

/** Staffing by site-local date; undefined means no mechanics are known (bay window applies). */
export type CapacityStaffing = ReadonlyMap<string, CapacityDayStaffing>;

/**
 * Hours the site can work on a day: the present mechanics' net hours, capped by
 * the bays' open window. Without staffing data the open window of all bays applies.
 */
function dayAvailable(
  hours: EffectiveHours,
  activeBayCount: number,
  staffing: CapacityDayStaffing | undefined,
): Prisma.Decimal {
  const windowHours = openWindowHours(hours).times(activeBayCount);
  return staffing
    ? Prisma.Decimal.min(staffing.hours, windowHours)
    : windowHours;
}

/**
 * AUT-3837: caps today's site-wide free hours by what the active bays have left
 * from now, and by the mechanics' time left minus the booked work still ahead
 * (also work without a bay or mechanic).
 */
export function capDayFree(
  days: CapacityDayInput[],
  bays: WorkshopCapacityBayDto[],
  orders: CapacityOrderRow[],
  staffing?: CapacityStaffing,
): CapacityDayInput[] {
  return days.map((day) => {
    const { ahead } = day;
    if (!ahead) return day;
    const bayHours = bays
      .filter((bay) => bay.isActive)
      .flatMap((bay) => bay.days.filter((cell) => cell.date === day.date))
      .reduce((sum, cell) => sum.plus(cell.freeHours), ZERO);
    const hoursLeft = staffing?.get(day.date)?.hoursLeft;
    if (!hoursLeft) return { ...day, freeCap: bayHours };
    const stillBooked = bookedHoursAhead(
      ahead,
      orders.filter((order) => order.localDate === day.date),
    );
    const mechanicHours = Prisma.Decimal.max(
      hoursLeft.minus(stillBooked),
      ZERO,
    );
    return { ...day, freeCap: Prisma.Decimal.min(bayHours, mechanicHours) };
  });
}

/**
 * AUT-3835: what approval would take from the day's available hours (the bay window can absorb part of it).
 * Count and hours only: no name or reason leaves the server here.
 */
function pendingLeaveFigures(
  hours: EffectiveHours,
  activeBayCount: number,
  staffing: CapacityDayStaffing | undefined,
): WorkshopCapacityDayDto['pendingLeave'] {
  const pending = staffing?.pendingLeave;
  if (!staffing || !pending || pending.count === 0) return null;
  const approved = { ...staffing, hours: staffing.hours.minus(pending.hours) };
  return {
    count: pending.count,
    hours: roundHours(
      dayAvailable(hours, activeBayCount, staffing).minus(
        dayAvailable(hours, activeBayCount, approved),
      ),
    ),
  };
}

/** Hours a bay can work on a day: the open window, zero when closed. */
export function openWindowHours(hours: EffectiveHours): Prisma.Decimal {
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return ZERO;
  }
  const open = parseHhMm(hours.openTime);
  const close = parseHhMm(hours.closeTime);
  const minutes =
    close.hour * 60 +
    close.minute -
    (open.hour * 60 + open.minute) -
    breakMinutes(hours);
  return new Prisma.Decimal(Math.max(0, minutes)).div(60);
}

function staffingFigures(
  staffing: CapacityDayStaffing | undefined,
): Pick<
  WorkshopCapacityDayDto,
  | 'mechanicCount'
  | 'presentMechanicCount'
  | 'absentMechanicNames'
  | 'absentMechanics'
> {
  return {
    mechanicCount: staffing?.mechanicCount ?? null,
    presentMechanicCount: staffing?.presentMechanicCount ?? null,
    absentMechanicNames: staffing?.absentMechanicNames ?? [],
    absentMechanics: staffing?.absentMechanics ?? [],
  };
}

export function buildCapacityDays(
  days: CapacityDayInput[],
  orders: CapacityOrderRow[],
  activeBayCount: number,
  staffing?: CapacityStaffing,
): WorkshopCapacityDayDto[] {
  return days.map(({ date, hours, freeCap }) => {
    const window = openWindowHours(hours);
    const dayStaffing = staffing?.get(date);
    const available = dayAvailable(hours, activeBayCount, dayStaffing);
    const booked = sumHours(orders.filter((order) => order.localDate === date));
    return {
      date,
      isClosed: hours.isClosed,
      openTime: hours.isClosed ? null : hours.openTime,
      closeTime: hours.isClosed ? null : hours.closeTime,
      capacityHours: roundHours(window),
      bookedHours: roundHours(booked),
      ...poolFigures(available, booked, freeCap),
      holidayName: hours.holidayName ?? null,
      isOverbooked: !hours.isClosed && booked.greaterThan(available),
      ...staffingFigures(dayStaffing),
      pendingLeave: pendingLeaveFigures(hours, activeBayCount, dayStaffing),
    };
  });
}

/**
 * Week totals from the unrounded day figures, so the browser never has to sum.
 * Booked, available and utilization cover the whole week; free hours only count
 * days from `today` on, because past capacity can no longer be booked. Hours
 * booked on closed days and overbooking are netted against the remaining days,
 * so free can differ from the sum of the day rows. The part of today that has
 * passed is not free either (AUT-3837).
 */
export function buildCapacityTotals(
  days: CapacityDayInput[],
  orders: CapacityOrderRow[],
  activeBayCount: number,
  today: string,
  staffing?: CapacityStaffing,
): WorkshopCapacityTotalsDto {
  const dates = new Set(days.map((day) => day.date));
  const upcoming = days.filter((day) => day.date >= today);
  const upcomingDates = new Set(upcoming.map((day) => day.date));
  const capacityOf = (list: CapacityDayInput[]) =>
    list.reduce(
      (sum, { date, hours }) =>
        sum.plus(dayAvailable(hours, activeBayCount, staffing?.get(date))),
      ZERO,
    );
  const available = capacityOf(days);
  const booked = sumHours(orders.filter((order) => dates.has(order.localDate)));
  const upcomingFree = capacityOf(upcoming)
    .minus(
      sumHours(orders.filter((order) => upcomingDates.has(order.localDate))),
    )
    .minus(passedFreeHours(upcoming, orders, activeBayCount, staffing));
  return {
    bookedHours: roundHours(booked),
    ...poolFigures(available, booked),
    freeHours: roundHours(upcomingFree.isNegative() ? ZERO : upcomingFree),
  };
}

/** Unbooked hours of a capped day that the cap takes away: they have passed. */
function passedFreeHours(
  days: CapacityDayInput[],
  orders: CapacityOrderRow[],
  activeBayCount: number,
  staffing: CapacityStaffing | undefined,
): Prisma.Decimal {
  return days.reduce((sum, { date, hours, freeCap }) => {
    if (!freeCap) return sum;
    const unbooked = dayAvailable(
      hours,
      activeBayCount,
      staffing?.get(date),
    ).minus(sumHours(orders.filter((order) => order.localDate === date)));
    return sum.plus(Prisma.Decimal.max(unbooked.minus(freeCap), ZERO));
  }, ZERO);
}

/** Pooled free hours (never negative) and utilization %, null without capacity. */
function poolFigures(
  available: Prisma.Decimal,
  booked: Prisma.Decimal,
  freeCap?: Prisma.Decimal,
): {
  availableHours: number;
  freeHours: number;
  utilizationPercent: number | null;
} {
  const unbooked = available.minus(booked);
  const free = freeCap ? Prisma.Decimal.min(unbooked, freeCap) : unbooked;
  return {
    availableHours: roundHours(available),
    freeHours: roundHours(free.isNegative() ? ZERO : free),
    utilizationPercent: available.isZero()
      ? null
      : Math.round(booked.div(available).times(1000).toNumber()) / 10,
  };
}

/**
 * Bays as rows, days as columns. Orders for a bay/day that is not in the input
 * lists are dropped, so callers may pass the whole site's order set.
 */
export function buildCapacityBays(input: {
  bays: CapacityBayInput[];
  days: CapacityDayInput[];
  orders: CapacityOrderRow[];
}): WorkshopCapacityBayDto[] {
  const capacityByDate = new Map(
    input.days.map(({ date, hours }) => [date, openWindowHours(hours)]),
  );
  const ordersByCell = new Map<string, CapacityOrderRow[]>();
  for (const order of input.orders) {
    if (order.bayId === null) {
      continue;
    }
    const key = cellKey(order.bayId, order.localDate);
    ordersByCell.set(key, [...(ordersByCell.get(key) ?? []), order]);
  }

  return input.bays.map((bay) => ({
    id: bay.id,
    name: bay.name,
    kind: bay.kind,
    sortOrder: bay.sortOrder,
    isActive: bay.isActive,
    days: input.days.map(({ date, ahead }) => {
      const cell = buildBayCell({
        date,
        ahead,
        // A deactivated bay has no bookable capacity: it only keeps its orders visible.
        capacity: bay.isActive ? (capacityByDate.get(date) ?? ZERO) : ZERO,
        orders: [...(ordersByCell.get(cellKey(bay.id, date)) ?? [])].sort(
          compareOrders,
        ),
      });
      return bay.isActive
        ? cell
        : { ...cell, isOverbooked: false, overloadHours: 0 };
    }),
  }));
}

/**
 * Orders without a bay (or, with `by: 'mechanic'`, without a mechanic) as one
 * row of cells, one per day. They have no capacity of their own, so free hours
 * stay zero and the row never overbooks.
 */
export function buildUnassignedCells(input: {
  days: CapacityDayInput[];
  orders: CapacityOrderRow[];
  by?: 'bay' | 'mechanic';
}): WorkshopCapacityCellDto[] {
  const resource = input.by === 'mechanic' ? 'mechanicId' : 'bayId';
  return input.days.map(({ date }) => ({
    ...buildCapacityCell({
      date,
      capacity: ZERO,
      orders: input.orders
        .filter(
          (order) =>
            order[resource] === null &&
            order.localDate === date &&
            // A hold needs no mechanic (AUT-2515): it must not read like an order still to staff.
            !(input.by === 'mechanic' && order.occupancyKind === 'ONLINE_HOLD'),
        )
        .sort(compareOrders),
    }),
    isOverbooked: false,
    overloadHours: 0,
  }));
}

export function sumHours(orders: CapacityOrderRow[]): Prisma.Decimal {
  return orders.reduce((sum, order) => sum.plus(order.plannedLaborHours), ZERO);
}

type CapacityCellInput = {
  date: string;
  capacity: Prisma.Decimal;
  orders: CapacityOrderRow[];
  /** AUT-3837: today's time ahead of a bay cell. */
  ahead?: DayAhead;
  /** AUT-3837: upper bound of the free hours (today only). */
  freeCap?: Prisma.Decimal;
};

/** A cell counted in labor hours (mechanics and the unassigned rows). */
export function buildCapacityCell(
  input: CapacityCellInput,
): WorkshopCapacityCellDto {
  const booked = sumHours(input.orders);
  return cellFigures(input, booked, booked.minus(input.capacity));
}

/**
 * A bay cell counts standing time, not labor hours (AUT-3824). It is overloaded
 * when the labor hours do not fit the appointment time or the opening hours.
 */
function buildBayCell(input: CapacityCellInput): WorkshopCapacityCellDto {
  const windows = input.orders.flatMap((order) => order.occupiedWindows ?? []);
  const occupied = occupiedHours(windows);
  const excess = input.orders.reduce(
    (sum, order) => sum.plus(order.excessLaborHours ?? ZERO),
    ZERO,
  );
  const overload = Prisma.Decimal.max(
    excess,
    sumHours(input.orders).minus(input.capacity),
  );
  const freeCap = input.ahead && unoccupiedHoursAhead(input.ahead, windows);
  return cellFigures({ ...input, freeCap }, occupied, overload);
}

function cellFigures(
  input: CapacityCellInput,
  booked: Prisma.Decimal,
  overload: Prisma.Decimal,
): WorkshopCapacityCellDto {
  const unbooked = input.capacity.minus(booked);
  const remaining = input.freeCap
    ? Prisma.Decimal.min(unbooked, input.freeCap)
    : unbooked;
  const overloadHours = Math.max(0, roundHours(overload));
  return {
    date: input.date,
    capacityHours: roundHours(input.capacity),
    bookedHours: roundHours(booked),
    freeHours: roundHours(remaining.isNegative() ? ZERO : remaining),
    isOverbooked: overloadHours > 0,
    overloadHours,
    orders: input.orders.map(toOrderDto),
  };
}

function toOrderDto(order: CapacityOrderRow): WorkshopCapacityOrderDto {
  return {
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    status: order.status,
    occupancyKind: order.occupancyKind,
    plate: order.plate,
    vehicleLabel: order.vehicleLabel,
    customerName: order.customerName,
    mechanicName: order.mechanicName,
    taskTitles: order.taskTitles,
    plannedLaborHours: roundHours(order.plannedLaborHours),
    plannedHoursSource: order.plannedHoursSource,
    dayIndex: order.dayIndex,
    dayCount: order.dayCount,
    scheduledStartAt: order.scheduledStartAt?.toISOString() ?? null,
    scheduledEndAt: order.scheduledEndAt?.toISOString() ?? null,
    blocksFrom: order.blocking?.start.toISOString() ?? null,
    blocksUntil: order.blocking?.end.toISOString() ?? null,
    carriedOverFrom: order.carriedOverFrom,
    ...(order.customerNotInformed && { customerNotInformed: true }),
  };
}

/** Unscheduled work already on the floor first, then by planned start. */
export function compareOrders(
  a: CapacityOrderRow,
  b: CapacityOrderRow,
): number {
  const aStart = a.scheduledStartAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const bStart = b.scheduledStartAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (aStart === bStart) {
    return a.orderNumber.localeCompare(b.orderNumber);
  }
  return aStart - bStart;
}

function cellKey(bayId: string | null, date: string): string {
  return `${bayId}|${date}`;
}

/** Upper bound for the day walk, guards against corrupt end timestamps. */
const MAX_ORDER_SPAN_DAYS = 60;

/**
 * Maps an order to its bay/day rows (bayId null = no bay yet). Multi-day orders spread their hours over
 * the open days between start and end, weighted by each day's opening window;
 * closed days and holidays get no share. Only rows inside the week are returned.
 */
export function toCapacityOrderRows(
  order: CapacitySourceOrder,
  week: CapacityWindow,
): CapacityOrderRow[] {
  // Walk-ins without a planned time occupy the bay today, as on the planner.
  // Active orders whose planned day has passed (still on the floor, or overdue)
  // are carried over to today while the shown week contains it.
  const scheduled = order.scheduled_start_at;
  // AUT-3827: a finished walk-in counts on its completion day.
  const startDate = scheduled
    ? formatLocalDate(scheduled, week.timezone)
    : unscheduledDay(order, week.today);
  if (startDate === null) {
    return [];
  }
  const dates = occupiedDates(startDate, order, week);
  const { total, source, perDay } = plannedHoursOf(order, dates, week);
  // Active orders whose last planned day has passed (still on the floor, or
  // overdue) are carried over to today while the shown week contains it.
  const carriedOver =
    staysOnToday(order, week.today) &&
    dates[dates.length - 1] < week.today &&
    week.dates.includes(week.today);
  // A finished order has nothing left to be overdue or occupied with.
  const carriedOverFrom =
    carriedOver && !isFinishedCapacityStatus(order.status) ? startDate : null;
  const shares = carriedOver
    ? [{ date: week.today, hours: total }]
    : (perDay ?? spreadAcrossDays(total, dates, week));
  return shares
    .map((share, index) => ({ ...share, dayIndex: index + 1 }))
    .filter((share) => week.dates.includes(share.date))
    .map((share) => ({
      orderId: order.id,
      orderNumber: order.order_number,
      status: order.status as WorkshopCapacityOrderStatus,
      occupancyKind: occupancyKindOf(order),
      bayId: order.bay_id ?? null,
      mechanicId: order.mechanic_id ?? null,
      localDate: share.date,
      plate: order.vehicle.plate,
      ...orderLabels(order),
      ...noticeState(order),
      plannedLaborHours: share.hours,
      plannedHoursSource: source,
      dayIndex: share.dayIndex,
      dayCount: shares.length,
      scheduledStartAt: scheduled,
      scheduledEndAt: order.scheduled_end_at,
      carriedOverFrom,
      tasks: order.tasks,
    }));
}

/** A scheduled order is open only once overdue; finished orders and holds never are. */
function isOpenCar(
  order: CapacitySourceOrder,
  lastDate: string,
  today: string,
): boolean {
  if (order.onlineHold || isFinishedCapacityStatus(order.status)) return false;
  // AUT-4621: a car with its customer is open only once its planned visit is overdue, like an appointment.
  const appointment =
    order.status === 'SCHEDULED' || Boolean(order.car_with_customer_since);
  return !appointment || lastDate < today;
}

/**
 * AUT-3826: a car that is still open when the coming week is planned. On the floor
 * (INTAKE, IN_PROGRESS) or overdue, and without a row in that week's grid, so
 * nothing is counted twice. A planned end on a closed day or outside the opening
 * hours gives no row. Finished orders and online holds are no open cars.
 */
function toOpenOrderRow(
  order: CapacitySourceOrder,
  week: CapacityWindow,
  countedOn: string,
): CapacityOrderRow | null {
  const scheduled = order.scheduled_start_at;
  const startDate = scheduled
    ? formatLocalDate(scheduled, week.timezone)
    : week.today;
  const dates = occupiedDates(startDate, order, week);
  if (!isOpenCar(order, dates[dates.length - 1], week.today)) return null;
  if (toCapacityOrderRows(order, week).length > 0) return null;
  const { total, source } = plannedHoursOf(order, dates, week);
  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status as WorkshopCapacityOrderStatus,
    occupancyKind: occupancyKindOf(order),
    bayId: order.bay_id ?? null,
    mechanicId: order.mechanic_id ?? null,
    localDate: countedOn,
    plate: order.vehicle.plate,
    ...orderLabels(order),
    ...noticeState(order),
    plannedLaborHours: total,
    plannedHoursSource: source,
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: scheduled,
    scheduledEndAt: order.scheduled_end_at,
    carriedOverFrom: scheduled ? startDate : null,
  };
}

/**
 * AUT-3826: the "still open from this week" line of the week after the current one
 * (null for every other week or without such orders). On Saturday and Sunday their
 * hours also count on the first open day of that week (`countedRows`).
 */
export function buildOpenFromThisWeek(
  orders: CapacitySourceOrder[],
  week: CapacityWindow,
): {
  countedRows: CapacityOrderRow[];
  openFromThisWeek: WorkshopCapacityOpenOrdersDto | null;
} {
  const nextMonday = comingMonday(week.today);
  const none = { countedRows: [], openFromThisWeek: null };
  if (week.dates[0] !== nextMonday) return none;
  const isWeekend = week.today >= addIsoDays(nextMonday, -2);
  const firstOpenDay = week.dates.find((date) =>
    openWindowHours(week.hoursFor(date)).greaterThan(ZERO),
  );
  const countedOn = isWeekend ? (firstOpenDay ?? null) : null;
  const rows = orders
    .map((order) => toOpenOrderRow(order, week, countedOn ?? week.today))
    .filter((row) => row !== null)
    .sort(compareOrders);
  if (rows.length === 0) return none;
  return {
    countedRows: countedOn ? rows : [],
    openFromThisWeek: {
      totalHours: roundHours(sumHours(rows)),
      countedOnDate: countedOn,
      orders: rows.map(toOrderDto),
    },
  };
}

function comingMonday(today: string): string {
  return addIsoDays(isoMondayOnOrBefore(today), 7);
}

/**
 * Earlier starts are only needed when the week shows today (carried over to it)
 * or is the coming week (AUT-3826: still-open line); others keep the lower bound.
 */
export function needsEarlierStarts(
  dates: readonly string[],
  today: string,
): boolean {
  return dates.includes(today) || dates[0] === comingMonday(today);
}

/**
 * One row per mechanic who owns LABOR hours of the order (task mechanic, else order
 * mechanic), each with that part of the day's hours. Orders without positions stay
 * with the order mechanic. Only for mechanic figures: bay and day totals keep one row.
 */
export function splitRowsByMechanic(
  rows: CapacityOrderRow[],
): CapacityOrderRow[] {
  return rows.flatMap((row) => {
    const tasks = row.tasks ?? [];
    const total = laborHoursOf(tasks);
    if (total.isZero()) {
      return [row];
    }
    return laborByMechanic(tasks, row).map((share) => ({
      ...row,
      mechanicId: share.mechanicId,
      mechanicName: share.mechanicName,
      taskTitles: taskTitlesOf(
        tasks.filter(
          (task) => (task.mechanic_id ?? row.mechanicId) === share.mechanicId,
        ),
      ),
      plannedLaborHours: row.plannedLaborHours.mul(share.hours).div(total),
    }));
  });
}

/** Day of an order without a planned start: today while open, else the completion day. */
function unscheduledDay(
  order: CapacitySourceOrder,
  today: string,
): string | null {
  return isFinishedCapacityStatus(order.status)
    ? (order.completedOn ?? null)
    : today;
}

/**
 * Whether an order with only past planned days shows on today. Finishing such
 * an order today keeps it there, so completing never frees hours (AUT-3827).
 */
function staysOnToday(order: CapacitySourceOrder, today: string): boolean {
  if (order.onlineHold) {
    return false;
  }
  return !isFinishedCapacityStatus(order.status) || order.completedOn === today;
}

function occupancyKindOf(
  order: CapacitySourceOrder,
): WorkshopCapacityOccupancyKind {
  if (order.onlineHold) {
    return 'ONLINE_HOLD';
  }
  return order.scheduled_start_at ? 'BOOKING' : 'UNSCHEDULED_ON_FLOOR';
}

/** AUT-2515: an occupying online hold as a capacity source row (same source as planner and MCP). */
export function holdToCapacitySource(hold: {
  id: string;
  bayId: string;
  start: Date;
  end: Date;
  customerName: string | null;
}): CapacitySourceOrder {
  return {
    id: hold.id,
    order_number: '',
    status: 'SCHEDULED',
    bay_id: hold.bayId,
    mechanic_id: null,
    scheduled_start_at: hold.start,
    scheduled_end_at: hold.end,
    vehicle: { plate: null },
    customer: hold.customerName
      ? { first_name: '', last_name: hold.customerName, company_name: null }
      : null,
    onlineHold: true,
    tasks: [],
  };
}

/** Same rule as the planner card: only an appointment can still be told about. */
function noticeState(
  order: CapacitySourceOrder,
): Pick<CapacityOrderRow, 'customerNotInformed'> {
  return order.status === 'SCHEDULED' && order.reschedule_notice_from_start_at
    ? { customerNotInformed: true }
    : {};
}

/** Display labels of an order for the chip: vehicle, customer, mechanic and task titles. */
function orderLabels(
  order: CapacitySourceOrder,
): Pick<
  CapacityOrderRow,
  'vehicleLabel' | 'customerName' | 'mechanicName' | 'taskTitles'
> {
  const { vehicle, customer } = order;
  const personName = customer
    ? `${customer.first_name} ${customer.last_name}`.trim()
    : '';
  return {
    vehicleLabel: `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim() || null,
    customerName: customer?.company_name?.trim() || personName || null,
    mechanicName: order.mechanic?.name ?? null,
    taskTitles: taskTitlesOf(order.tasks),
  };
}

function taskTitlesOf(tasks: { title?: string }[]): string[] {
  return tasks.flatMap((task) => (task.title ? [task.title] : []));
}

/** Local dates from start to end (inclusive); a single day without a later end. */
export function occupiedDates(
  startDate: string,
  order: Pick<CapacitySourceOrder, 'scheduled_start_at' | 'scheduled_end_at'>,
  week: CapacityWindow,
): string[] {
  const start = order.scheduled_start_at;
  const end = order.scheduled_end_at;
  const endDate =
    start && end && end > start
      ? formatLocalDate(new Date(end.getTime() - 1), week.timezone)
      : startDate;
  const dates = [startDate];
  let cursor = startDate;
  while (cursor < endDate && dates.length < MAX_ORDER_SPAN_DAYS) {
    cursor = addIsoDays(cursor, 1);
    dates.push(cursor);
  }
  return dates;
}

/** Splits `total` over the open dates by opening window; falls back to the start day. */
function spreadAcrossDays(
  total: Prisma.Decimal,
  dates: string[],
  week: CapacityWindow,
): { date: string; hours: Prisma.Decimal }[] {
  const weighted = dates
    .map((date) => ({ date, weight: openWindowHours(week.hoursFor(date)) }))
    .filter((day) => day.weight.greaterThan(ZERO));
  if (weighted.length <= 1) {
    return [{ date: weighted[0]?.date ?? dates[0], hours: total }];
  }
  const weightSum = weighted.reduce((sum, day) => sum.plus(day.weight), ZERO);
  return weighted.map((day) => ({
    date: day.date,
    hours: total.mul(day.weight).div(weightSum),
  }));
}

type DayShare = { date: string; hours: Prisma.Decimal };

/**
 * LABOR positions define the effort. Without any position the appointment
 * window counts, as the planner blocks it: [start, end) clipped to each
 * occupied day's opening window. `perDay` carries those clipped hours.
 */
function plannedHoursOf(
  order: CapacitySourceOrder,
  dates: string[],
  week: CapacityWindow,
): {
  total: Prisma.Decimal;
  source: WorkshopCapacityHoursSource;
  perDay: DayShare[] | null;
} {
  const hasPositions = order.tasks.some((task) => task.line_items.length > 0);
  const start = order.scheduled_start_at;
  const end = order.scheduled_end_at;
  if (hasPositions || !start || !end || end <= start) {
    return {
      total: laborHoursOf(order.tasks),
      source: 'POSITIONS',
      perDay: null,
    };
  }
  const days = dates.map((date) => ({
    date,
    hours: clippedWindowHours(date, start, end, week),
  }));
  const open = days.filter((day) => day.hours.greaterThan(ZERO));
  return {
    total: open.reduce((sum, day) => sum.plus(day.hours), ZERO),
    source: 'APPOINTMENT',
    perDay: open.length > 0 ? open : [{ date: dates[0], hours: ZERO }],
  };
}

/** Hours of [start, end) that fall into the day's opening window (site-local). */
function clippedWindowHours(
  date: string,
  start: Date,
  end: Date,
  week: CapacityWindow,
): Prisma.Decimal {
  const span = { start, end };
  const segments = openSegments(week.timezone, date, week.hoursFor(date), span);
  const covered = segments.reduce(
    (sum, part) => sum + part.end.getTime() - part.start.getTime(),
    0,
  );
  return new Prisma.Decimal(covered).div(3_600_000);
}

/**
 * Open LABOR hours of an order that fall on `day`, by the capacity grid's own day rule
 * (`toCapacityOrderRows`): later orders count 0, multi-day orders their share, overdue active
 * orders are carried over to today (only when `day` is today). Like the grid, a SCHEDULED order
 * without a start counts nothing. DONE tasks no longer count. `byMechanic` splits the hours by
 * task mechanic; a null id means the order's mechanic.
 */
export function plannedLaborHoursOnDay(
  order: {
    id: string;
    order_number: string;
    status: string;
    bay_id: string | null;
    scheduled_start_at: Date | null;
    scheduled_end_at: Date | null;
    vehicle: { plate?: string | null };
    tasks: {
      status?: string;
      mechanic_id?: string | null;
      line_items: CapacityLine[];
    }[];
  },
  week: Pick<CapacityWindow, 'timezone' | 'today' | 'hoursFor'>,
  day: string,
): {
  hours: number;
  byMechanic: { mechanicId: string | null; hours: number }[];
} {
  const nothing = { hours: 0, byMechanic: [] };
  // Finished orders (the board's status view lists them too) never load a day.
  if (!['SCHEDULED', 'INTAKE', 'IN_PROGRESS'].includes(order.status)) {
    return nothing;
  }
  if (order.scheduled_start_at === null && order.status === 'SCHEDULED') {
    return nothing;
  }
  const tasks = order.tasks.map((task) => ({
    status: task.status,
    mechanic_id: task.mechanic_id,
    line_items: laborQuantities(task.line_items),
  }));
  const rows = toCapacityOrderRows(
    {
      ...order,
      mechanic_id: null,
      vehicle: { plate: order.vehicle.plate ?? null },
      tasks,
    },
    { ...week, dates: [day] },
  );
  const planned = sumHours(rows);
  const open = tasks.filter((task) => task.status !== 'DONE');
  if (planned.isZero() || (tasks.length > 0 && open.length === 0)) {
    return nothing;
  }
  const total = laborHoursOf(tasks);
  // Without positions the appointment window counts, for the order's mechanic.
  const shares = total.isZero()
    ? [{ mechanicId: null, hours: planned }]
    : laborByMechanic(open, { mechanicId: null, mechanicName: null }).map(
        (share) => ({
          mechanicId: share.mechanicId,
          hours: planned.mul(share.hours).div(total),
        }),
      );
  return {
    hours: roundHours(
      shares.reduce((sum, share) => sum.plus(share.hours), ZERO),
    ),
    byMechanic: shares.map((share) => ({
      mechanicId: share.mechanicId,
      hours: roundHours(share.hours),
    })),
  };
}

type CapacityLine = Parameters<typeof laborLineHours>[0] & { type: string };

/** LABOR hours per line, under `quantity` as the capacity rows read them. */
function laborQuantities(
  lineItems: CapacityLine[],
): { quantity: Prisma.Decimal }[] {
  return lineItems
    .filter((item) => item.type === 'LABOR')
    .map((item) => ({ quantity: laborLineHours(item) }));
}

/** Total LABOR hours of an order's tasks, as the capacity grid counts them (one source). */
export function plannedLaborHoursOf(
  tasks: {
    line_items: CapacityLine[];
  }[],
): number {
  return roundHours(
    laborHoursOf(
      tasks.map((task) => ({
        line_items: laborQuantities(task.line_items),
      })),
    ),
  );
}

function roundHours(value: Prisma.Decimal): number {
  return value.toDecimalPlaces(2).toNumber();
}
