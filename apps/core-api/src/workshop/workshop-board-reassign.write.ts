import {
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertAssignableBoardResources } from './workshop-board-assign.helpers.js';
import {
  assertBoardStateUnchanged,
  expectedBoardStateWhere,
} from './workshop-board-expected-state.helpers.js';
import {
  applyBoardHandover,
  assertHandoverConfirmed,
  findRunningBoardWork,
  WORKSHOP_BOARD_ERROR_CODES,
} from './workshop-board-handover.helpers.js';
import { ACTIVE_ORDER_STATUSES } from './workshop-board-scope.js';

export interface ReassignMove {
  orderId: string;
  /** Mechanic the caller saw on the order; another one fails the whole request. */
  expectedMechanicId: string;
  mechanicId: string;
  /** Confirms that open labor time of the previous mechanic ends. */
  endRunningTime?: boolean;
}

interface Scope {
  tenantId: string;
  siteId: string;
}

function orderNotFound(orderId: string): NotFoundException {
  return new NotFoundException({
    code: WORKSHOP_BOARD_ERROR_CODES.ORDER_NOT_FOUND,
    message: `Workshop order ${orderId} not found`,
  });
}

/** Without open labor time, started tasks simply follow the order to the new mechanic. */
async function handOverRunningTime(
  tx: Prisma.TransactionClient,
  tenantId: string,
  move: ReassignMove,
): Promise<void> {
  const running = await findRunningBoardWork(tx, tenantId, move.orderId);
  if (running.entries.length === 0) return;
  const handover = move.endRunningTime ? 'ALL' : undefined;
  assertHandoverConfirmed(running, handover);
  await applyBoardHandover(tx, {
    tenantId,
    handover: 'ALL',
    running,
    previousMechanicId: move.expectedMechanicId,
  });
}

async function moveOrder(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: Scope,
  move: ReassignMove,
  status: string,
): Promise<void> {
  if (!ACTIVE_ORDER_STATUSES.some((active) => active === status)) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_BOARD_ERROR_CODES.ORDER_NOT_ACTIVE,
      message: `Cannot assign resources to an order in terminal status ${status}`,
    });
  }
  await assertAssignableBoardResources({
    tx,
    tenantId,
    siteId,
    mechanicId: move.mechanicId,
  });
  const expected = { expectedMechanicId: move.expectedMechanicId };
  const stateCheck = { tenantId, siteId, orderId: move.orderId, expected };
  await assertBoardStateUnchanged(tx, stateCheck);
  await handOverRunningTime(tx, tenantId, move);
  const result = await tx.workshopOrder.updateMany({
    where: {
      id: move.orderId,
      tenant_id: tenantId,
      site_id: siteId,
      AND: expectedBoardStateWhere(expected),
    },
    data: { mechanic_id: move.mechanicId },
  });
  if (result.count === 0) {
    await assertBoardStateUnchanged(tx, stateCheck);
    throw orderNotFound(move.orderId);
  }
}

/** The same error, naming the row it came from. */
function namingRow(
  error: unknown,
  orderId: string,
  orderNumber: string | undefined,
): unknown {
  if (!(error instanceof HttpException)) return error;
  const body = error.getResponse();
  if (typeof body !== 'object') return error;
  return new HttpException(
    { ...body, orderId, ...(orderNumber && { orderNumber }) },
    error.getStatus(),
  );
}

/** Moves every order inside the caller's transaction; the first failing row aborts all of them. */
export async function applyReassignMoves(
  tx: Prisma.TransactionClient,
  scope: Scope,
  moves: ReassignMove[],
): Promise<void> {
  for (const move of moves) {
    const order = await tx.workshopOrder.findFirst({
      where: {
        id: move.orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      select: { order_number: true, status: true },
    });
    try {
      if (!order) throw orderNotFound(move.orderId);
      await moveOrder(tx, scope, move, order.status);
    } catch (error) {
      throw namingRow(error, move.orderId, order?.order_number);
    }
  }
}
