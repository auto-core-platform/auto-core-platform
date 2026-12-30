import { LoanerBookingStatus, WorkshopOrderStatus } from '@prisma/client';
import type {
  PlannerBookingDto,
  PlannerUnassignedOrderDto,
  PlannerCustomerDto,
  PlannerTyreSetDto,
  PlannerVehicleDto,
} from './dto/workshop-planner.dto.js';
import { floorOccupancy } from './workshop-floor-occupancy.js';
import { effectiveBringAt } from './workshop-bring-time.js';
import {
  laborByMechanic,
  laborHoursOf,
  type MechanicTask,
} from './workshop-mechanic-hours.js';
import type { RequirementTask } from './workshop-planner.bay-requirement.js';
import { withMechanicOverlapWarnings } from './workshop-planner.mechanic-overlaps.js';
import type { TimeWindow } from './workshop-planner.window.js';

/** A loaner booking that still means "this customer gets a loaner car". */
export function activeLoanerBookings(tenantId: string) {
  return {
    where: {
      tenant_id: tenantId,
      status: {
        notIn: [LoanerBookingStatus.CANCELLED, LoanerBookingStatus.NO_SHOW],
      },
    },
    select: { id: true },
  };
}

/** The order fields the planner renders, loaded with customer, vehicle and mechanic. */
export type PlannerBookableOrder = {
  id: string;
  order_number: string;
  status: WorkshopOrderStatus;
  bay_id: string | null;
  mechanic_id: string | null;
  mechanic: { name: string } | null;
  reported_issue?: string | null;
  customer: {
    id: string;
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
  vehicle: {
    id: string;
    make: string;
    model: string;
    year: number;
    plate: string | null;
  } | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  bring_at?: Date | null;
  bring_at_manual?: boolean;
  pickup_promised_at?: Date | null;
  customer_waits?: boolean;
  key_drop?: boolean;
  /** AUT-2078: set while the customer is not told that the appointment moved. */
  reschedule_notice_from_start_at?: Date | null;
  /** AUT-4621: set while the customer has the car. */
  car_with_customer_since?: Date | null;
  /** LABOR positions by task; loaded for the grid only. */
  tasks?: Array<MechanicTask & RequirementTask>;
  /** Only the active ones are loaded. */
  loaner_bookings?: { id: string }[];
};

type PlannerVehicleRow = NonNullable<PlannerBookableOrder['vehicle']>;
type BookableOrder = PlannerBookableOrder & {
  bay_id: string;
  vehicle: PlannerVehicleRow;
};

/**
 * One booking per order that has a bay and a vehicle: its scheduled slot when it has one,
 * otherwise the floor occupancy in `unscheduledWindow` (null when today is out of range).
 */
export function buildPlannerBookings(
  orders: PlannerBookableOrder[],
  unscheduledWindow: TimeWindow | null,
  tyreSetsByVehicle?: ReadonlyMap<string, PlannerTyreSetDto[]>,
  now: Date = new Date(),
): PlannerBookingDto[] {
  return withMechanicOverlapWarnings(
    orders
      .filter(isBookable)
      .flatMap((order) => bookingForOrder(order, unscheduledWindow, now))
      .map((booking) => withTyreSets(booking, tyreSetsByVehicle)),
  );
}

/** Orders without a bay, for the "not yet planned" list. Start and end are passed on as stored, each null when missing. */
export function buildUnassignedOrders(
  orders: PlannerBookableOrder[],
): PlannerUnassignedOrderDto[] {
  return orders
    .filter((order) => !order.bay_id)
    .map((order) => ({
      orderId: order.id,
      orderNumber: order.order_number,
      status: order.status as PlannerUnassignedOrderDto['status'],
      mechanicId: order.mechanic_id,
      mechanicName: order.mechanic?.name ?? null,
      scheduledStartAt: order.scheduled_start_at?.toISOString() ?? null,
      scheduledEndAt: order.scheduled_end_at?.toISOString() ?? null,
      ...bringOf(order),
      ...(order.pickup_promised_at
        ? { pickupPromisedAt: order.pickup_promised_at.toISOString() }
        : {}),
      customer: toPlannerCustomer(order.customer),
      vehicle: order.vehicle ? toPlannerVehicle(order.vehicle) : null,
      ...(order.car_with_customer_since ? { carWithCustomer: true } : {}),
      ...visitDetailsOf(order),
    }));
}

/** Concern and loaner car, as the day list shows them (AUT-3923). */
function visitDetailsOf(
  order: PlannerBookableOrder,
): Pick<PlannerBookingDto, 'reportedIssue' | 'loanerCar'> {
  return {
    ...(order.reported_issue?.trim()
      ? { reportedIssue: order.reported_issue.trim() }
      : {}),
    ...(order.loaner_bookings?.length ? { loanerCar: true } : {}),
  };
}

/** Adds `tyreSets` only when the vehicle has stored sets; absent otherwise. */
function withTyreSets(
  booking: PlannerBookingDto,
  tyreSetsByVehicle: ReadonlyMap<string, PlannerTyreSetDto[]> | undefined,
): PlannerBookingDto {
  const tyreSets = tyreSetsByVehicle?.get(booking.vehicle.id);
  return tyreSets?.length ? { ...booking, tyreSets } : booking;
}

function isBookable(order: PlannerBookableOrder): order is BookableOrder {
  return Boolean(order.bay_id && order.vehicle);
}

function bookingForOrder(
  order: BookableOrder,
  unscheduledWindow: TimeWindow | null,
  now: Date,
): PlannerBookingDto[] {
  if (order.scheduled_start_at && order.scheduled_end_at) {
    // An overdue order on the floor keeps its bay until closing, like in the slot search (AUT-2409).
    const occupancy = floorOccupancy(
      order,
      unscheduledWindow ?? {
        start: order.scheduled_end_at,
        end: order.scheduled_end_at,
      },
      now,
    );
    // Without today in the shown range the order keeps its planned window.
    if (occupancy?.overdueSince && unscheduledWindow) {
      return [
        toPlannerBooking(order, 'OVERDUE_ON_FLOOR', occupancy.window, {
          overdueSince: occupancy.overdueSince.toISOString(),
          plannedStartAt: order.scheduled_start_at.toISOString(),
        }),
      ];
    }
    return [
      toPlannerBooking(order, 'BOOKING', {
        start: order.scheduled_start_at,
        end: order.scheduled_end_at,
      }),
    ];
  }
  if (!unscheduledWindow) {
    return [];
  }
  return [toPlannerBooking(order, 'UNSCHEDULED_ON_FLOOR', unscheduledWindow)];
}

function toPlannerBooking(
  order: BookableOrder,
  occupancyKind: PlannerBookingDto['occupancyKind'],
  span: TimeWindow,
  extra: Pick<PlannerBookingDto, 'overdueSince' | 'plannedStartAt'> = {},
): PlannerBookingDto {
  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status as PlannerBookingDto['status'],
    occupancyKind,
    bayId: order.bay_id,
    mechanicId: order.mechanic_id,
    mechanicName: order.mechanic?.name ?? null,
    ...mechanicSharesOf(order),
    scheduledStartAt: span.start.toISOString(),
    scheduledEndAt: span.end.toISOString(),
    customer: toPlannerCustomer(order.customer),
    vehicle: toPlannerVehicle(order.vehicle),
    ...extra,
    ...bringOf(order),
    ...(order.pickup_promised_at
      ? { pickupPromisedAt: order.pickup_promised_at.toISOString() }
      : {}),
    ...(order.reschedule_notice_from_start_at &&
    order.status === WorkshopOrderStatus.SCHEDULED
      ? { customerNotInformed: true }
      : {}),
    ...(order.car_with_customer_since ? { carWithCustomer: true } : {}),
    ...visitDetailsOf(order),
  };
}

/** AUT-4622: only what differs from "bring the car when the work starts". */
function bringOf(
  order: PlannerBookableOrder,
): Pick<
  PlannerBookingDto,
  'bringAt' | 'bringAtManual' | 'customerWaits' | 'keyDrop'
> {
  const start = order.scheduled_start_at;
  const bringAt =
    start &&
    effectiveBringAt({
      bring_at: order.bring_at,
      scheduled_start_at: start,
    });
  return {
    ...(bringAt && (bringAt < start || order.key_drop)
      ? { bringAt: bringAt.toISOString() }
      : {}),
    ...(order.bring_at_manual ? { bringAtManual: true } : {}),
    ...(order.customer_waits ? { customerWaits: true } : {}),
    ...(order.key_drop ? { keyDrop: true } : {}),
  };
}

/** Same assignment as board and capacity; absent when everything is the order mechanic's. */
function mechanicSharesOf(
  order: PlannerBookableOrder,
): Pick<PlannerBookingDto, 'mechanicShares'> {
  const tasks = order.tasks ?? [];
  const byMechanic = laborByMechanic(tasks, {
    mechanicId: order.mechanic_id,
    mechanicName: order.mechanic?.name ?? null,
  });
  if (byMechanic.every((entry) => entry.mechanicId === order.mechanic_id)) {
    return {};
  }
  const total = laborHoursOf(tasks);
  return {
    mechanicShares: byMechanic.map((entry) => ({
      mechanicId: entry.mechanicId,
      mechanicName: entry.mechanicName,
      share: entry.hours.div(total).toNumber(),
    })),
  };
}

export function toPlannerCustomer(
  customer: PlannerBookableOrder['customer'],
): PlannerCustomerDto | null {
  if (!customer) {
    return null;
  }
  return {
    id: customer.id,
    displayName:
      customer.company_name?.trim() ||
      `${customer.first_name} ${customer.last_name}`.trim(),
  };
}

export function toPlannerVehicle(
  vehicle: PlannerVehicleRow,
): PlannerVehicleDto {
  return {
    id: vehicle.id,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    plate: vehicle.plate ?? undefined,
  };
}
