import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import {
  findLiveOrderForVehicle,
  LIVE_ORDER_STATUSES,
  pickClosestScheduledOrder,
  unconfirmedOrders,
} from './workshop-intake-query.helpers.js';
import { parseScheduleInstant } from './workshop-schedule-instant.js';
import { formatLocalDate } from './workshop-planner.time.js';

/**
 * 409 for a vehicle that already has a live order. The body names the order so the intake dialog can link to it;
 * the global filter forwards `orderId` and `orderNumber` for this code only.
 */
export function vehicleHasActiveOrderConflict(order: {
  id: string;
  order_number: string;
}): ConflictException {
  return new ConflictException({
    code: 'VEHICLE_HAS_ACTIVE_ORDER',
    message: `Vehicle already has active order ${order.order_number}`,
    orderId: order.id,
    orderNumber: order.order_number,
  });
}

export interface ScheduledOrderCandidate {
  id: string;
  order_number: string;
  scheduled_start_at: Date | null;
}

/**
 * 409 for an intake that would take over an appointment on another day. The body names the order and its start so
 * the client can ask: take this appointment, or create a separate order. Nothing is promoted silently.
 */
export function scheduledOrderDecisionRequiredConflict(
  order: ScheduledOrderCandidate,
): ConflictException {
  return new ConflictException({
    code: 'SCHEDULED_ORDER_DECISION_REQUIRED',
    message: `Vehicle has scheduled order ${order.order_number} on another day`,
    orderId: order.id,
    orderNumber: order.order_number,
    scheduledStartAt: order.scheduled_start_at?.toISOString() ?? '',
  });
}

type ExpectedTexts = Pick<
  CreateWorkshopOrderDto,
  'expectedReportedIssue' | 'expectedNotes'
>;

function textIs(
  field: 'reported_issue' | 'notes',
  expected: string | undefined,
): Prisma.WorkshopOrderWhereInput[] {
  if (expected === undefined) {
    return [];
  }
  return expected === ''
    ? [{ OR: [{ [field]: null }, { [field]: '' }] }]
    : [{ [field]: expected }];
}

/**
 * AUT-3906: the take-over only writes while the appointment still carries the texts the client prefilled, so a
 * colleague's change is never overwritten.
 */
export function expectedTextsWhere(
  dto: ExpectedTexts,
): Prisma.WorkshopOrderWhereInput {
  const conditions = [
    ...textIs('reported_issue', dto.expectedReportedIssue),
    ...textIs('notes', dto.expectedNotes),
  ];
  return conditions.length > 0 ? { AND: conditions } : {};
}

/** After a take-over that matched no row: an order that is still scheduled was refused because of its texts. */
export async function assertScheduledTextsUnchanged(
  tx: Prisma.TransactionClient,
  target: { id: string; tenantId: string; siteId: string },
  dto: ExpectedTexts,
): Promise<void> {
  if (!expectedTextsWhere(dto).AND) {
    return;
  }
  const stillScheduled = await tx.workshopOrder.findFirst({
    where: {
      id: target.id,
      tenant_id: target.tenantId,
      site_id: target.siteId,
      status: WorkshopOrderStatus.SCHEDULED,
    },
    select: { id: true },
  });
  if (stillScheduled) {
    throw new ConflictException({
      code: 'SCHEDULED_ORDER_TEXT_CHANGED',
      message: 'The appointment texts were changed in the meantime',
    });
  }
}

export async function findScheduledOrdersForVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<ScheduledOrderCandidate[]> {
  return tx.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      status: WorkshopOrderStatus.SCHEDULED,
    },
    select: { id: true, order_number: true, scheduled_start_at: true },
  });
}

export async function resolveSiteTimeZone(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<string> {
  const site = await tx.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { timezone: true },
  });
  return site?.timezone ?? 'Europe/Vienna';
}

/**
 * The scheduled order an intake may take over: the one named by `scheduledOrderId`, or the closest one only when
 * its appointment is today (or has no start). Any other day needs an explicit decision; `createSeparate` takes none.
 */
export async function resolveScheduledOrderTarget(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: Pick<
    CreateWorkshopOrderDto,
    'vehicleId' | 'scheduledOrderId' | 'createSeparate'
  >,
): Promise<ScheduledOrderCandidate | null> {
  if (dto.createSeparate) {
    return null;
  }
  const scheduled = await findScheduledOrdersForVehicle(
    tx,
    tenantId,
    siteId,
    dto.vehicleId,
  );
  if (dto.scheduledOrderId) {
    const chosen = scheduled.find((order) => order.id === dto.scheduledOrderId);
    if (!chosen) {
      // Taken over by a concurrent request meanwhile: that is a conflict, not a missing order.
      const live = await findLiveOrderForVehicle(
        tx,
        tenantId,
        siteId,
        dto.vehicleId,
      );
      if (live) {
        throw vehicleHasActiveOrderConflict(live);
      }
      throw new NotFoundException(
        `Scheduled order ${dto.scheduledOrderId} not found for this vehicle`,
      );
    }
    return chosen;
  }
  if (scheduled.length === 0) {
    return null;
  }
  const closest = pickClosestScheduledOrder(scheduled);
  if (!closest.scheduled_start_at) {
    return closest;
  }
  const timeZone = await resolveSiteTimeZone(tx, tenantId, siteId);
  const isToday =
    formatLocalDate(closest.scheduled_start_at, timeZone) ===
    formatLocalDate(new Date(), timeZone);
  if (!isToday) {
    throw scheduledOrderDecisionRequiredConflict(closest);
  }
  return closest;
}

export interface LiveOrderDays {
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
}

export interface AppointmentWindow {
  start: Date;
  end: Date;
}

/**
 * The site-local days a window covers. An end at midnight does not reach into the next day.
 */
function localDays(start: Date, end: Date, timeZone: string): [string, string] {
  const last = new Date(Math.max(start.getTime(), end.getTime() - 1));
  return [formatLocalDate(start, timeZone), formatLocalDate(last, timeZone)];
}

/**
 * AUT-3776: whether a live order takes up one of the days of a new appointment. A started order also takes up today
 * (the car is in the shop), and everything between today and its planned window. An appointment without a start
 * counts as today, as in `resolveScheduledOrderTarget`.
 */
export function liveOrderSharesDay(
  order: LiveOrderDays,
  window: AppointmentWindow,
  timeZone: string,
  now: Date = new Date(),
): boolean {
  const start = order.scheduled_start_at ?? now;
  let [first, last] = localDays(
    start,
    order.scheduled_end_at ?? start,
    timeZone,
  );
  if (order.status !== WorkshopOrderStatus.SCHEDULED) {
    const today = formatLocalDate(now, timeZone);
    first = today < first ? today : first;
    last = today > last ? today : last;
  }
  const [from, to] = localDays(window.start, window.end, timeZone);
  return first <= to && from <= last;
}

/**
 * The window as the booking will store it (`parseScheduleInstant`, AUT-2514); null when a value is unparsable.
 */
function parseAppointmentWindow(
  startRaw: string,
  endRaw: string,
): AppointmentWindow | null {
  const start = parseScheduleInstant(startRaw);
  const end = parseScheduleInstant(endRaw);
  const valid = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime());
  return valid ? { start, end } : null;
}

/**
 * The guard of a planned order (AUT-3776): a vehicle may have a second appointment next to its live order when
 * they lie on different days. Without a window every live order blocks; an unparsable value is left to the booking
 * check, which answers with its field error.
 */
export async function assertNoLiveOrderOnDays(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: Pick<
    CreateWorkshopOrderDto,
    | 'vehicleId'
    | 'scheduledStartAt'
    | 'scheduledEndAt'
    | 'confirmedOpenOrderIds'
  >,
): Promise<void> {
  const orders = await tx.workshopOrder.findMany({
    where: {
      ...unconfirmedOrders(dto.confirmedOpenOrderIds ?? []),
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: dto.vehicleId,
      status: { in: LIVE_ORDER_STATUSES },
    },
    select: {
      id: true,
      order_number: true,
      status: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
    },
    orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
  });
  if (orders.length === 0) {
    return;
  }
  let clash: (typeof orders)[number] | undefined = orders[0];
  if (dto.scheduledStartAt && dto.scheduledEndAt) {
    const window = parseAppointmentWindow(
      dto.scheduledStartAt,
      dto.scheduledEndAt,
    );
    if (!window) {
      return;
    }
    const timeZone = await resolveSiteTimeZone(tx, tenantId, siteId);
    clash = orders.find((order) => liveOrderSharesDay(order, window, timeZone));
  }
  if (clash) {
    throw vehicleHasActiveOrderConflict(clash);
  }
}
