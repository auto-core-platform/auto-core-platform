import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  pickClientSafeHttpErrorParams,
  pickClientSafeHttpErrorStructuredDetails,
} from '../common/errors/client-safe-http-error-codes.js';
import {
  assertSelectionsFit,
  type RequisitionSelection,
} from './parts-requisition-lifecycle.already-ordered.js';

const selection = (
  lineId: string,
  lineQuantity: number,
): RequisitionSelection => ({
  lineId,
  itemNo: `ITEM-${lineId}`,
  workshopOrderNumber: `WO-${lineId}`,
  lineQuantity: new Prisma.Decimal(lineQuantity),
  reservations: [],
  quantity: new Prisma.Decimal(1),
});

const transaction = (rows: unknown[]) => {
  const findMany = vi
    .fn<(args: unknown) => Promise<unknown[]>>()
    .mockResolvedValue(rows);
  const tx = {
    partsReservation: { findMany },
  } as unknown as Prisma.TransactionClient;
  return { tx, findMany };
};

const orderedRow = (lineId: string) => ({
  workshop_task_line_item_id: lineId,
  purchase_order_item: {
    purchase_order: { id: `po-${lineId}`, order_number: `PO-${lineId}` },
  },
});

const refusal = async (promise: Promise<void>): Promise<ConflictException> =>
  promise.then(
    () => {
      throw new Error('expected a conflict');
    },
    (error: unknown) => error as ConflictException,
  );

describe('assertSelectionsFit (AUT-2784)', () => {
  it('reads nothing when every selection fits', async () => {
    const { tx, findMany } = transaction([]);

    await assertSelectionsFit(tx, 'tenant-1', [selection('a', 1)]);

    expect(findMany).not.toHaveBeenCalled();
  });

  it('names every already ordered line and leaves fitting lines out', async () => {
    const { tx, findMany } = transaction([orderedRow('a'), orderedRow('b')]);

    const error = await refusal(
      assertSelectionsFit(tx, 'tenant-1', [
        selection('a', 0),
        selection('b', 0),
        selection('c', 1),
      ]),
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          workshop_task_line_item_id: { in: ['a', 'b'] },
          purchase_order_item: { is: { tenant_id: 'tenant-1' } },
        }),
      }),
    );
    const body = error.getResponse() as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'SHORTAGE_ALREADY_ORDERED',
      itemNo: 'ITEM-a',
      workshopOrderNumber: 'WO-a',
      orderNumber: 'PO-a',
    });
    expect(pickClientSafeHttpErrorParams(body)).toEqual({
      itemNo: 'ITEM-a',
      workshopOrderNumber: 'WO-a',
      orderNumber: 'PO-a',
    });
    expect(pickClientSafeHttpErrorStructuredDetails(body)).toEqual({
      alreadyOrdered: ['a', 'b'].map((id) => ({
        itemNo: `ITEM-${id}`,
        workshopOrderNumber: `WO-${id}`,
        purchaseOrderId: `po-${id}`,
        orderNumber: `PO-${id}`,
      })),
    });
  });

  it('keeps the generic conflict when no purchase order covers the line', async () => {
    const { tx } = transaction([]);

    const error = await refusal(
      assertSelectionsFit(tx, 'tenant-1', [selection('a', 0)]),
    );

    expect(error.message).toBe(
      'Reservation quantity exceeds the workshop line quantity.',
    );
  });

  it('drops incomplete rows before they reach the client', () => {
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'SHORTAGE_ALREADY_ORDERED',
        alreadyOrdered: [{ itemNo: 'only' }, 'text'],
      }),
    ).toEqual({});
  });
});
