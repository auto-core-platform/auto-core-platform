import {
  LeaveDayPart,
  type BayKind,
  type WorkshopHoliday,
  type WorkshopOpeningHour,
} from '@prisma/client';
import type {
  PlannerBayDto,
  PlannerEmployeeAwayDto,
  PlannerGridResponseDto,
  PlannerHolidayDto,
  PlannerMechanicDayDto,
  PlannerOnlineRequestDto,
  PlannerTyreSetDto,
} from './dto/workshop-planner.dto.js';
import type { WorkshopOpeningHourDto } from './dto/workshop-settings.dto.js';
import {
  buildPlannerBookings,
  buildUnassignedOrders,
  type PlannerBookableOrder,
} from './workshop-planner.bookings.js';
import {
  withBayRequirements,
  type BayBoundType,
} from './workshop-planner.bay-requirement.js';
import type { BookingHoldWindow } from './workshop-booking-holds.js';
import { effectiveHours } from './workshop-planner.hours.js';
import { eachLocalDate, formatUtcDate } from './workshop-planner.time.js';
import {
  windowOverlaps,
  type PlannerRange,
  type TimeWindow,
} from './workshop-planner.window.js';

export type PlannerGridSettings = {
  timezone: string;
  slot_minutes: number;
  openingHours: WorkshopOpeningHour[];
};

export type PlannerBayRow = {
  id: string;
  name: string;
  kind: BayKind;
  sort_order: number;
  is_active: boolean;
};

export type PlannerLeaveRow = {
  id: string;
  start_on: Date;
  end_on: Date;
  day_part?: LeaveDayPart;
  employee: { id: string; name: string };
};

export type PlannerGridInput = {
  settings: PlannerGridSettings;
  range: PlannerRange;
  bays: PlannerBayRow[];
  holidays: WorkshopHoliday[];
  leaveRequests: PlannerLeaveRow[];
  orders: PlannerBookableOrder[];
  /** Active orders without a bay, still to be planned. */
  unassignedOrders?: PlannerBookableOrder[];
  /** All matching unassigned orders; `unassignedOrders` may hold only the first rows. */
  unassignedTotal?: number;
  /** Verified online holds in the range; shown as "online request" blocks. */
  holds: BookingHoldWindow[];
  todayWindow: TimeWindow;
  mechanicDays?: PlannerMechanicDayDto[];
  /** Request time; decides which floor orders are overdue. */
  now?: Date;
  /** Appointment types that need a bay kind (AUT-4141). */
  appointmentTypes?: BayBoundType[];
  /** Stored tyre sets by vehicle id; undefined when the caller may not read tyre sets. */
  tyreSetsByVehicle?: ReadonlyMap<string, PlannerTyreSetDto[]>;
};

/** Assembles the planner grid from already-loaded rows. Pure: no I/O and no clock. */
export function buildPlannerGrid(
  input: PlannerGridInput,
): PlannerGridResponseDto {
  const { settings, range, holidays } = input;
  const unscheduledWindow = windowOverlaps(input.todayWindow, range)
    ? input.todayWindow
    : null;
  return {
    timezone: settings.timezone,
    slotMinutes: settings.slot_minutes,
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    bays: input.bays.map(toPlannerBay),
    openings: settings.openingHours.map(toOpeningDto),
    holidays: expandPlannerHolidays(
      eachLocalDate(range.from, range.to, settings.timezone),
      holidays,
      settings.openingHours,
    ),
    employeesAway: input.leaveRequests.map(toEmployeeAway),
    // Overdue floor orders are loaded without a range filter; only those that touch the range are shown.
    bookings: withBayRequirements(
      buildPlannerBookings(
        input.orders,
        unscheduledWindow,
        input.tyreSetsByVehicle,
        input.now,
      ),
      input.orders,
      input.appointmentTypes,
    ).filter((booking) =>
      windowOverlaps(
        {
          start: new Date(booking.scheduledStartAt),
          end: new Date(booking.scheduledEndAt),
        },
        range,
      ),
    ),
    mechanicDays: input.mechanicDays ?? [],
    onlineRequests: input.holds.map(toOnlineRequest),
    unassignedOrders: buildUnassignedOrders(input.unassignedOrders ?? []),
    unassignedTotal: input.unassignedTotal ?? 0,
  };
}

/** Holiday overlay for each local date that carries a holiday. */
export function expandPlannerHolidays(
  localDates: string[],
  holidays: WorkshopHoliday[],
  openings: WorkshopOpeningHour[],
): PlannerHolidayDto[] {
  return localDates.flatMap((date): PlannerHolidayDto[] => {
    const hours = effectiveHours(date, holidays, openings);
    if (!hours.holidayName) {
      return [];
    }
    return [
      {
        date,
        name: hours.holidayName,
        isClosed: hours.isClosed,
        openTime: hours.openTime,
        closeTime: hours.closeTime,
      },
    ];
  });
}

function toOnlineRequest(hold: BookingHoldWindow): PlannerOnlineRequestDto {
  return {
    requestId: hold.id,
    bayId: hold.bayId,
    customerName: hold.customerName,
    start: hold.start.toISOString(),
    end: hold.end.toISOString(),
  };
}

function toPlannerBay(bay: PlannerBayRow): PlannerBayDto {
  return {
    id: bay.id,
    name: bay.name,
    kind: bay.kind,
    sortOrder: bay.sort_order,
    isActive: bay.is_active,
  };
}

function toOpeningDto(hour: WorkshopOpeningHour): WorkshopOpeningHourDto {
  return {
    weekday: hour.weekday,
    isClosed: hour.is_closed,
    openTime: hour.open_time,
    closeTime: hour.close_time,
    breakStart: hour.break_start,
    breakEnd: hour.break_end,
  };
}

function toEmployeeAway(leave: PlannerLeaveRow): PlannerEmployeeAwayDto {
  return {
    employeeId: leave.employee.id,
    name: leave.employee.name,
    startOn: formatUtcDate(leave.start_on),
    endOn: formatUtcDate(leave.end_on),
    leaveId: leave.id,
    dayPart: leave.day_part ?? LeaveDayPart.FULL,
  };
}
