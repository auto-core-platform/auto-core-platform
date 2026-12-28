import { WorkshopOrderStatus } from '@prisma/client';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { formatLocalDate } from './workshop-planner.time.js';

/** AUT-3827: done work stays booked time on the capacity page. Cancelled orders never count. */
export const FINISHED_CAPACITY_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
];

export function isFinishedCapacityStatus(status: string): boolean {
  return FINISHED_CAPACITY_STATUSES.some((finished) => finished === status);
}

/** True when a status change event finishes the work (invoicing a completed order does not). */
function finishesWork(payload: unknown): boolean {
  const change = payload as { from_status?: string; to_status?: string } | null;
  return (
    isFinishedCapacityStatus(change?.to_status ?? '') &&
    !isFinishedCapacityStatus(change?.from_status ?? '')
  );
}

/**
 * Site-local day each order was finished, for orders finished within
 * [from, to). Orders carry no completion timestamp; the status change events
 * do. The latest one wins, so a reopened order counts its last completion.
 */
export async function loadCompletionDays(
  prisma: Pick<PrismaService, 'domainEvent'>,
  input: {
    tenantId: string;
    siteId: string;
    from: Date;
    to: Date;
    timezone: string;
  },
): Promise<Map<string, string>> {
  const events = await prisma.domainEvent.findMany({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      event_type: DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
      occurred_at: { gte: input.from, lt: input.to },
    },
    orderBy: { sequence: 'asc' },
    select: { entity_id: true, occurred_at: true, payload: true },
  });
  return new Map(
    events
      .filter((event) => finishesWork(event.payload))
      .map((event) => [
        event.entity_id,
        formatLocalDate(event.occurred_at, input.timezone),
      ]),
  );
}

/** When each order was last finished, for those finished after `after`. */
export async function loadLastCompletions(
  prisma: Pick<PrismaService, 'domainEvent'>,
  input: {
    tenantId: string;
    siteId: string;
    orderIds: string[];
    after: Date;
  },
): Promise<Map<string, Date>> {
  const events = await prisma.domainEvent.findMany({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      entity_id: { in: input.orderIds },
      event_type: DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1,
      occurred_at: { gt: input.after },
    },
    orderBy: { sequence: 'asc' },
    select: { entity_id: true, occurred_at: true, payload: true },
  });
  return new Map(
    events
      .filter((event) => finishesWork(event.payload))
      .map((event) => [event.entity_id, event.occurred_at]),
  );
}
