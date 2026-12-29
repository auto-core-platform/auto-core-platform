import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { IntakeDayOrderDto } from './dto/workshop-intake-day.dto.js';
import {
  activeLoanerBookings,
  toPlannerCustomer,
  toPlannerVehicle,
} from './workshop-planner.bookings.js';
import { CHECK_IN_ALLOWED_ORDER_STATUSES } from './workshop-check-in.rules.js';
import type { PlannerRange } from './workshop-planner.window.js';

/** Statuses in which the car has not been accepted: still an appointment, or called off. */
const NOT_ACCEPTED: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.CANCELLED,
];

type Scope = { tenantId: string; siteId: string };

/** When each appointment left SCHEDULED, newest last (an undone intake can be accepted again). */
async function appointmentAcceptances(
  prisma: PrismaService,
  { tenantId, siteId }: Scope,
  where: {
    occurred_at?: { gte: Date; lt: Date };
    entity_id?: { in: string[] };
  },
): Promise<Map<string, Date>> {
  const events = await prisma.domainEvent.findMany({
    where: {
      ...where,
      tenant_id: tenantId,
      site_id: siteId,
      event_type: DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
      payload: { path: ['from_status'], equals: WorkshopOrderStatus.SCHEDULED },
    },
    select: { entity_id: true, occurred_at: true },
    orderBy: { occurred_at: 'asc' },
  });
  return new Map(
    events.map((event) => [event.entity_id, event.occurred_at] as const),
  );
}

function latestInRange(
  { from, to }: PlannerRange,
  times: (Date | null)[],
): Date | undefined {
  return times
    .filter((time): time is Date => !!time && time >= from && time < to)
    .sort((a, b) => b.getTime() - a.getTime())[0];
}

/**
 * AUT-3923: the orders accepted within the range, by the time of acceptance: an appointment when it left SCHEDULED
 * (whatever day it was booked for), any other order (walk-in) when it was created. A car that comes back for a second
 * visit (AUT-4621) counts again when its arrival was recorded. Internal stock preparation has no customer to accept.
 */
export async function loadIntakeDay(
  prisma: PrismaService,
  scope: Scope,
  range: PlannerRange,
): Promise<IntakeDayOrderDto[]> {
  const { tenantId, siteId } = scope;
  const inRange = { gte: range.from, lt: range.to };
  const promoted = await appointmentAcceptances(prisma, scope, {
    occurred_at: inRange,
  });
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      status: { notIn: NOT_ACCEPTED },
      OR: [
        { id: { in: [...promoted.keys()] } },
        { createdAt: inRange },
        { visits: { some: { tenant_id: tenantId, returned_at: inRange } } },
      ],
    },
    include: {
      customer: true,
      vehicle: true,
      check_in: { select: { status: true } },
      loaner_bookings: activeLoanerBookings(tenantId),
      visits: {
        where: { tenant_id: tenantId, returned_at: inRange },
        select: { returned_at: true },
      },
    },
  });
  // An order created today may have been accepted later than the range, so look without the time limit.
  const acceptances = await appointmentAcceptances(prisma, scope, {
    entity_id: { in: orders.map((order) => order.id) },
  });
  return orders
    .flatMap((order) => {
      const acceptedAt = latestInRange(range, [
        acceptances.get(order.id) ?? order.createdAt,
        ...order.visits.map((visit) => visit.returned_at),
      ]);
      return acceptedAt ? [{ order, acceptedAt }] : [];
    })
    .sort((a, b) => a.acceptedAt.getTime() - b.acceptedAt.getTime())
    .map(({ order, acceptedAt }) => ({
      orderId: order.id,
      orderNumber: order.order_number,
      acceptedAt: acceptedAt.toISOString(),
      customer: toPlannerCustomer(order.customer),
      vehicle: toPlannerVehicle(order.vehicle),
      ...(order.reported_issue?.trim()
        ? { reportedIssue: order.reported_issue.trim() }
        : {}),
      checkInOpen:
        CHECK_IN_ALLOWED_ORDER_STATUSES.has(order.status) &&
        order.check_in?.status !== 'COMPLETED',
      loanerCar: order.loaner_bookings.length > 0,
    }));
}
