import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  BLOCKER_ORDER_STATUSES,
  deriveWorkshopOrderBlocker,
} from './workshop-order-blocker.js';

/** `sortField` of the order list that sorts by how long an order has been hanging. */
export const BLOCKER_SORT_FIELD = 'blockerSince';

/** Just what {@link deriveWorkshopOrderBlocker} reads. */
export const WORKSHOP_ORDER_BLOCKER_SELECT = {
  id: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  scheduled_start_at: true,
  pickup_promised_at: true,
  mechanic_id: true,
  check_in: { select: { status: true, createdAt: true } },
  tasks: {
    select: {
      status: true,
      mechanic_id: true,
      updatedAt: true,
      line_items: {
        select: { type: true, part_execution_status: true, createdAt: true },
      },
    },
  },
  estimates: {
    select: {
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: {
          status: true,
          valid_until: true,
          sent_at: true,
          overruns: { select: { is_open: true, detected_at: true } },
        },
      },
    },
  },
} as const satisfies Prisma.WorkshopOrderSelect;

/**
 * Ids of one page sorted by the start of the reason (`asc` = longest hanging first). The reason is derived, not
 * stored, so the orders that can have one are read with a narrow select and sorted here; orders without a reason
 * (invoiced, cancelled) follow, newest first.
 */
export async function findBlockerSortedOrderIds(
  prisma: PrismaService,
  scope: { tenant_id: string; site_id: string },
  where: Prisma.WorkshopOrderWhereInput,
  page: { skip: number; pageSize: number; direction: 'asc' | 'desc' },
): Promise<string[]> {
  const candidates = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenant_id,
      site_id: scope.site_id,
      AND: [where, { status: { in: BLOCKER_ORDER_STATUSES } }],
    },
    select: WORKSHOP_ORDER_BLOCKER_SELECT,
  });
  const now = new Date();
  const sign = page.direction === 'asc' ? 1 : -1;
  const sorted = candidates
    .map((order) => ({
      id: order.id,
      since: deriveWorkshopOrderBlocker(order, now)?.since.getTime() ?? 0,
    }))
    .sort((a, b) => sign * (a.since - b.since) || a.id.localeCompare(b.id));
  const ids = sorted
    .slice(page.skip, page.skip + page.pageSize)
    .map((entry) => entry.id);
  if (ids.length === page.pageSize) return ids;

  const rest = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenant_id,
      site_id: scope.site_id,
      AND: [where, { status: { notIn: BLOCKER_ORDER_STATUSES } }],
    },
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: Math.max(0, page.skip - sorted.length),
    take: page.pageSize - ids.length,
  });
  return [...ids, ...rest.map((order) => order.id)];
}
