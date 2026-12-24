import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Order each set is currently out for: its newest status-changing event is a CHECK_OUT booked for that order
 * (AUT-2661). A later CHECK_IN or DISPOSED therefore never counts, and neither does a CHECK_OUT without an order.
 */
export async function loadCheckOutOrders(
  prisma: Pick<PrismaService, 'tyreSetEvent'>,
  tenantId: string,
  events: Pick<Prisma.TyreSetEventWhereInput, 'tyre_set_id' | 'tyre_set'>,
): Promise<Map<string, string>> {
  const latest = await prisma.tyreSetEvent.findMany({
    where: {
      ...events,
      tenant_id: tenantId,
      event_type: { notIn: ['INSPECTED', 'OWNER_CHANGED'] },
    },
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
    distinct: ['tyre_set_id'],
    select: { tyre_set_id: true, event_type: true, workshop_order_id: true },
  });
  return new Map(
    latest.flatMap((event) =>
      event.event_type === 'CHECK_OUT' && event.workshop_order_id
        ? [[event.tyre_set_id, event.workshop_order_id] as const]
        : [],
    ),
  );
}
