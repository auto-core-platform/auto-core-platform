import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockPurchaseOrderForChange } from './purchase-order-locks.js';

type Item = { id: string; parts_reservation: { id: string } | null };

/** `before` and `after`: the lines as read before the locks and once the header is held. */
function createTx(before: Item[], after: Item[]) {
  const locked: string[] = [];
  const tx = {
    purchaseOrderItem: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(after),
    },
    $queryRaw: vi.fn((_sql: TemplateStringsArray, table: Prisma.Sql) => {
      locked.push(table.sql);
      return Promise.resolve([]);
    }),
  };
  return { tx: tx as unknown as Prisma.TransactionClient, locked };
}

const linked: Item = { id: 'item-1', parts_reservation: { id: 'slice-1' } };
const free: Item = { id: 'item-1', parts_reservation: null };

describe('lockPurchaseOrderForChange', () => {
  it('locks reservations, header, then lines', async () => {
    const { tx, locked } = createTx([linked], [linked]);

    await lockPurchaseOrderForChange(tx, 'tenant-1', 'po-1');

    expect(locked).toEqual([
      'parts_reservations',
      'purchase_orders',
      'purchase_order_items',
    ]);
  });

  it('answers 409 and locks no line when a reservation was linked while it waited for the header', async () => {
    const { tx, locked } = createTx([free], [linked]);

    await expect(
      lockPurchaseOrderForChange(tx, 'tenant-1', 'po-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(locked).toEqual(['purchase_orders']);
  });
});
