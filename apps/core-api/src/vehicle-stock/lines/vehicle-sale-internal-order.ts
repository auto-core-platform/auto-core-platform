import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { executeReleaseReservation } from '../../parts-requisition/parts-requisition-lifecycle.helpers.js';
import { lockWorkshopTasks } from '../../purchase/purchase-lock.helpers.js';
import type { AtpService } from '../../inventory/atp.service.js';
import type { LedgerService } from '../../inventory/ledger.service.js';
import {
  assertLineQuantityDemand,
  findLineReservationHistory,
  handleDeletedLineItems,
} from '../../workshop/workshop-task-line-items.helpers.js';
import {
  lockWorkshopRows,
  type LockWorkshopRowsParams,
} from '../../workshop/workshop-task.helpers.js';

import { SALE_STATE_CHANGED_MESSAGE } from '../vehicle-sale.guards.js';

export const VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED =
  'VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED';
export const VEHICLE_SALE_LINE_IN_INTERNAL_ORDER =
  'VEHICLE_SALE_LINE_IN_INTERNAL_ORDER';

/** What happens to a position of the internal order when the sale lets go of it. */
export const INTERNAL_ORDER_RESOLUTIONS = ['remove', 'keep'] as const;
export type InternalOrderResolution =
  (typeof INTERNAL_ORDER_RESOLUTIONS)[number];

/** A stock-prep order still being worked on; a completed one already put its cost on the car. */
const CLOSED_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
];

export const openStockPrepWhere = (scope: {
  tenantId: string;
  siteId: string;
  vehicleId: string;
}) =>
  ({
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
    vehicle_id: scope.vehicleId,
    purpose: WorkshopOrderPurpose.STOCK_PREP,
    status: { notIn: CLOSED_STATUSES },
  }) satisfies Prisma.WorkshopOrderWhereInput;

/** The relation a sale line needs to say where it stands in the internal order. */
export const INTERNAL_ORDER_LINK_INCLUDE = {
  workshop_task_line_item: {
    select: {
      id: true,
      part_execution_status: true,
      workshop_task_id: true,
      workshop_task: {
        select: {
          workshop_order: {
            select: { id: true, order_number: true, status: true },
          },
        },
      },
    },
  },
} satisfies Prisma.VehicleSaleLineInclude;

export type InternalOrderLink = Prisma.VehicleSaleLineGetPayload<{
  include: typeof INTERNAL_ORDER_LINK_INCLUDE;
}>['workshop_task_line_item'];

/** The internal order a sale line is on; a cancelled order line no longer counts. */
export function internalOrderOf(link: InternalOrderLink | undefined) {
  if (
    !link ||
    link.part_execution_status === WorkshopPartLineExecutionStatus.CANCELLED
  ) {
    return null;
  }
  const order = link.workshop_task.workshop_order;
  return {
    id: order.id,
    order_number: order.order_number,
    open: !CLOSED_STATUSES.includes(order.status),
  };
}

export function internalOrderDecisionRequired(): ConflictException {
  return new ConflictException({
    code: VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED,
    message:
      'The position is in an open internal order. Choose to remove it there or keep it on the car.',
  });
}

export function lineInInternalOrder(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: VEHICLE_SALE_LINE_IN_INTERNAL_ORDER,
    message:
      'The quantity of a position in the internal order cannot change. Remove the position and add it again.',
  });
}

/**
 * Locks the tasks of the sale's positions on an open internal order and returns their ids. Billing and goods receipts
 * lock tasks before the site: a change that takes positions off the order calls this before its site lock.
 */
export async function lockInternalOrderTasks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  saleId: string,
): Promise<string[]> {
  const lines = await tx.vehicleSaleLine.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_sale_id: saleId,
      workshop_task_line_item_id: { not: null },
    },
    include: INTERNAL_ORDER_LINK_INCLUDE,
  });
  const taskIds = lines.flatMap(({ workshop_task_line_item: link }) =>
    link && internalOrderOf(link)?.open ? [link.workshop_task_id] : [],
  );
  await lockWorkshopTasks(tx, tenantId, taskIds);
  return taskIds;
}

export type InternalOrderRemoval = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  /** From `lockInternalOrderTasks`. */
  lockedTaskIds: readonly string[];
  atp: AtpService;
  ledger: LedgerService;
};

/**
 * Takes positions off the open internal order the way the workshop removes a line: reservations are released,
 * a part that was already fitted or staged is refused (the workshop's own error), and history is kept.
 */
export async function removeFromInternalOrder(
  ctx: InternalOrderRemoval,
  links: readonly InternalOrderLink[],
): Promise<void> {
  const { tx, tenantId, siteId } = ctx;
  for (const link of links) {
    if (!link || !internalOrderOf(link)?.open) continue;
    const taskId = link.workshop_task_id;
    // Put on the order while this waited. Locking its task now would be the wrong order.
    if (!ctx.lockedTaskIds.includes(taskId)) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STATE_CHANGED',
        message: SALE_STATE_CHANGED_MESSAGE,
      });
    }
    const lock = (
      tableName: LockWorkshopRowsParams['tableName'],
      ids: string[],
    ) => lockWorkshopRows({ tx, tableName, tenantId, ids, siteId });
    await lock('workshop_tasks', [taskId]);
    await lock('workshop_task_line_items', [link.id]);
    const existing = [
      { id: link.id, part_execution_status: link.part_execution_status },
    ];
    const history = await findLineReservationHistory(
      tx,
      tenantId,
      siteId,
      existing,
    );
    await lock(
      'parts_reservations',
      history.map((reservation) => reservation.id),
    );
    // An empty replacement removes the line, so it must have no fitted or staged quantity.
    assertLineQuantityDemand(
      existing,
      { items: [], expectedLineItemsVersion: 0 },
      history,
    );
    await handleDeletedLineItems(
      {
        tx,
        tenantId,
        siteId,
        taskId,
        releaseReservation: (reservationId, dto) =>
          executeReleaseReservation(
            tx,
            tenantId,
            siteId,
            reservationId,
            dto,
            ctx.atp,
            ctx.ledger,
          ),
      },
      existing,
      [],
      history,
    );
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
  }
}
