import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  claimOrderTote,
  releaseEmptyOrderTote,
} from './workshop-order-tote.js';

function buildTx(options: { staged?: number; claimed?: number } = {}) {
  const tx = {
    $queryRaw: vi.fn(() => Promise.resolve([{ id: 'order-1' }])),
    partsReservation: {
      count: vi.fn(() => Promise.resolve(options.staged ?? 0)),
    },
    workshopOrder: {
      updateMany: vi.fn((_args: unknown) =>
        Promise.resolve({ count: options.claimed ?? 1 }),
      ),
    },
  };
  return { tx, db: tx as unknown as Prisma.TransactionClient };
}

describe('order staging tote (AUT-4436)', () => {
  it('releases the tote of an open order with nothing staged, never of a cancelled one', async () => {
    const { tx, db } = buildTx();

    await releaseEmptyOrderTote(db, 'tenant-1', 'order-1');

    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        tenant_id: 'tenant-1',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
      },
      data: { staging_location_id: null },
    });
  });

  it('keeps the tote while something is staged', async () => {
    const { tx, db } = buildTx({ staged: 1 });

    await releaseEmptyOrderTote(db, 'tenant-1', 'order-1');

    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to stage into a tote that was released since it was read', async () => {
    const { db } = buildTx({ claimed: 0 });

    await expect(
      claimOrderTote(db, 'tenant-1', 'order-1', 'tote-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_PART_ISSUE_CHANGED' },
    });
  });
});
