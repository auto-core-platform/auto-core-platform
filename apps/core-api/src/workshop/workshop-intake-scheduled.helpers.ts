import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import {
  findLiveOrderForVehicle,
  pickClosestScheduledOrder,
} from './workshop-intake-query.helpers.js';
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

async function resolveSiteTimeZone(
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
