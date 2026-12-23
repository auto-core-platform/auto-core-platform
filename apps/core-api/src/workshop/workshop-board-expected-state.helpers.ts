import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { WORKSHOP_BOARD_ERROR_CODES } from './workshop-board-handover.helpers.js';

/** The assignment the caller saw before it asked for the change (AUT-3747). Undefined = not checked. */
export interface ExpectedBoardState {
  expectedMechanicId?: string | null;
  expectedBayId?: string | null;
}

/** Condition for the write itself, so a change committed after the check still blocks it. */
export function expectedBoardStateWhere({
  expectedMechanicId,
  expectedBayId,
}: ExpectedBoardState): Prisma.WorkshopOrderWhereInput {
  return {
    ...(expectedMechanicId !== undefined && {
      mechanic_id: expectedMechanicId,
    }),
    ...(expectedBayId !== undefined && { bay_id: expectedBayId }),
  };
}

function assignmentConflict(
  orderNumber: string,
  assignee: string | undefined,
): ConflictException {
  if (!assignee) {
    return new ConflictException({
      code: WORKSHOP_BOARD_ERROR_CODES.ASSIGNMENT_REMOVED,
      message: 'The assignment was removed in the meantime.',
      orderNumber,
    });
  }
  return new ConflictException({
    code: WORKSHOP_BOARD_ERROR_CODES.ASSIGNMENT_CHANGED,
    message: 'The order was assigned differently in the meantime.',
    orderNumber,
    assignee,
  });
}

/** Throws 409 when the order's mechanic or bay is no longer what the caller saw. */
export async function assertBoardStateUnchanged(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    expected: ExpectedBoardState;
  },
): Promise<void> {
  const { tenantId, siteId, orderId, expected } = params;
  const { expectedMechanicId, expectedBayId } = expected;
  if (expectedMechanicId === undefined && expectedBayId === undefined) return;

  const current = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      order_number: true,
      mechanic_id: true,
      bay_id: true,
      mechanic: { select: { name: true } },
      bay: { select: { name: true } },
    },
  });
  // A vanished order is reported as not found by the write.
  if (!current) return;

  if (
    expectedMechanicId !== undefined &&
    current.mechanic_id !== expectedMechanicId
  ) {
    throw assignmentConflict(current.order_number, current.mechanic?.name);
  }
  if (expectedBayId !== undefined && current.bay_id !== expectedBayId) {
    throw assignmentConflict(current.order_number, current.bay?.name);
  }
}
