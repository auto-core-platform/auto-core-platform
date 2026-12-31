import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';
import { invoicesOfCurrentRound } from '../invoices/invoice-billing-rounds.helpers.js';
import {
  assertLinesNotBilled,
  BILLING_INVOICE_STATUS,
  billedLineConflict,
} from './workshop-billed-line.guard.js';
import { assertOrderEditable } from './workshop-order.helpers.js';

export type PartLineScope = {
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
  lineItemId: string;
};

const PART_LINE_SELECT = {
  id: true,
  description: true,
  quantity: true,
  catalog_item_id: true,
  part_execution_status: true,
  workshop_task: {
    select: {
      workshop_order: {
        select: {
          status: true,
          purpose: true,
          scheduled_start_at: true,
          staging_location_id: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopTaskLineItemSelect;

type PartLine = Prisma.WorkshopTaskLineItemGetPayload<{
  select: typeof PART_LINE_SELECT;
}>;

/** The refusal of an action on a finished order, with the next step in its text (AUT-4827). */
export function orderCompleted(
  code:
    | 'WORKSHOP_PART_UNDO_ORDER_COMPLETED'
    | 'WORKSHOP_PART_RETURN_ORDER_COMPLETED',
): BadRequestException {
  return new BadRequestException({
    code,
    message: 'Workshop order is already completed',
  });
}

/**
 * An invoiced order needs a credit note, except when it was closed without an invoice (internal work only, AUT-3911).
 * Only the current billing round counts: an earlier one may have an invoice although this one was closed internally.
 */
async function invoicedOrderConflict(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: PartLineScope,
): Promise<ConflictException> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      billing_round: true,
      invoices: {
        where: {
          tenant_id: tenantId,
          status: BILLING_INVOICE_STATUS,
          fully_credited_at: null,
        },
        select: { billing_round: true, fully_credited_at: true },
      },
    },
  });
  if (order && invoicesOfCurrentRound(order).length > 0) {
    return billedLineConflict();
  }
  return new ConflictException({
    code: 'WORKSHOP_ORDER_CLOSED_WITHOUT_INVOICE',
    message: 'The order was closed without an invoice.',
  });
}

/**
 * Reads a part line whose parts may still be taken back; every refusal has a code. Call with the task row locked.
 * `completedError` refuses a finished order; without it a finished order passes.
 */
export async function loadOpenPartLine(
  tx: Prisma.TransactionClient,
  scope: PartLineScope,
  completedError?: BadRequestException,
): Promise<PartLine> {
  const { tenantId, siteId, orderId, taskId, lineItemId } = scope;
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineItemId,
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      workshop_task_id: taskId,
      workshop_task: {
        workshop_order_id: orderId,
        workshop_order: { site_id: siteId },
      },
    },
    select: PART_LINE_SELECT,
  });
  if (!line) {
    throw new NotFoundException({
      code: 'TASK_LINE_NOT_FOUND',
      message: `Part line ${lineItemId} was not found`,
    });
  }
  await assertLinesNotBilled(tx, tenantId, [line.id]);
  const order = line.workshop_task.workshop_order;
  if (order.status === WorkshopOrderStatus.INVOICED) {
    throw await invoicedOrderConflict(tx, scope);
  }
  assertOrderEditable(order);
  if (completedError && order.status === WorkshopOrderStatus.COMPLETED) {
    throw completedError;
  }
  return line;
}
