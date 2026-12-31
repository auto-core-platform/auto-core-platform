import { ConflictException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import { WORKSHOP_PART_ISSUE_CHANGED } from './workshop-part-issue-errors.js';
import {
  assignFreeToteToOrder,
  TOTE_OCCUPYING_ORDER_STATUSES,
} from './workshop-staging-tote.helpers.js';

export const STAGING_TOTE_NONE_FREE_CODE = 'STAGING_TOTE_NONE_FREE';

/** A cancelled or stopped order keeps its box until the parts desk confirms it went back to stock (AUT-4079). */
const RELEASABLE_STATUSES = TOTE_OCCUPYING_ORDER_STATUSES.filter(
  (status) => status !== WorkshopOrderStatus.CANCELLED,
);

/** An order with nothing left staged (issued or put back) lets go of its tote, so others can use it (AUT-4436). */
export async function releaseEmptyOrderTote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  // Lock first: a concurrent pick that already holds the order row commits before the count below.
  await lockWorkshopOrderForUpdate(tx, tenantId, orderId);
  const staged = await tx.partsReservation.count({
    where: {
      tenant_id: tenantId,
      quantity_staged: { gt: 0 },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
  });
  if (staged > 0) return;
  await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      status: { in: RELEASABLE_STATUSES },
    },
    data: { staging_location_id: null },
  });
}

/**
 * Locks the order row and confirms it still holds `toteId`: a tote released since it was read may belong to
 * another order by now, so nothing may be staged into it.
 */
export async function claimOrderTote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  toteId: string,
): Promise<void> {
  const { count } = await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      staging_location_id: toteId,
    },
    data: { staging_location_id: toteId },
  });
  if (count !== 1) {
    throw new ConflictException({
      code: WORKSHOP_PART_ISSUE_CHANGED,
      message: 'The staging tote of the order changed. Refresh and retry.',
    });
  }
}

/**
 * The tote that parts go back into when an issue is undone: the order's current one, else `previousToteId` if it
 * is still free, else the next free one. Never a tote of another order.
 */
export async function ensureOrderTote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
  previousToteId: string,
): Promise<string> {
  const order = await tx.workshopOrder.findFirstOrThrow({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { staging_location_id: true },
  });
  if (order.staging_location_id) {
    await claimOrderTote(tx, tenantId, orderId, order.staging_location_id);
    return order.staging_location_id;
  }
  const tote = await assignFreeToteToOrder(
    tx,
    tenantId,
    siteId,
    orderId,
    previousToteId,
  );
  if (!tote) {
    throw new ConflictException({
      code: STAGING_TOTE_NONE_FREE_CODE,
      message: 'No staging tote is free.',
    });
  }
  return tote.id;
}
