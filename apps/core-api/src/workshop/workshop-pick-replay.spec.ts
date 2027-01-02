import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  claimPickKey,
  PICK_PARTS_IDEMPOTENCY_SCOPE,
  rememberPickKey,
} from './workshop-pick-replay.js';

const dto = {
  destinationLocationId: 'tote-1',
  items: [{ workshopTaskLineItemId: 'line-1', quantity: 3 }],
};
const request = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  orderId: 'wo-1',
  key: 'key-1',
  dto,
};

function createTx() {
  return {
    httpIdempotencyKey: {
      deleteMany: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    inventoryTransaction: { findMany: vi.fn() },
  };
}
const asTx = (tx: ReturnType<typeof createTx>) =>
  tx as unknown as Prisma.TransactionClient;

describe('workshop pick replay', () => {
  it('claims a fresh key under the tenant and lets the caller book', async () => {
    const tx = createTx();

    await expect(claimPickKey(asTx(tx), request)).resolves.toBeNull();

    expect(tx.httpIdempotencyKey.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            scope: PICK_PARTS_IDEMPOTENCY_SCOPE,
            key: 'key-1',
          }),
        ],
        skipDuplicates: true,
      }),
    );
    expect(tx.inventoryTransaction.findMany).not.toHaveBeenCalled();
  });

  it('rebuilds the first answer from the ledger in booking order', async () => {
    const tx = createTx();
    await claimPickKey(asTx(tx), request);
    const [{ request_hash }] =
      tx.httpIdempotencyKey.createMany.mock.calls[0][0].data;
    tx.httpIdempotencyKey.createMany.mockResolvedValue({ count: 0 });
    tx.httpIdempotencyKey.findFirst.mockResolvedValue({
      request_hash,
      resource_id: 'WO-PICK-wo-1-1',
    });
    const row = (suffix: string, location: string, quantity: string) => ({
      reference_id: `WO-PICK-wo-1-1:${suffix}`,
      location_id: location,
      quantity: new Prisma.Decimal(quantity),
    });
    tx.inventoryTransaction.findMany.mockResolvedValue([
      row('line-1:2', 'bin-b', '-0.2'),
      row('line-1:1', 'bin-a', '-0.1'),
    ]);

    await expect(claimPickKey(asTx(tx), request)).resolves.toEqual({
      id: 'wo-1',
      stagingLocationId: 'tote-1',
      transferGroupId: 'WO-PICK-wo-1-1',
      movedLines: [
        {
          workshopTaskLineItemId: 'line-1',
          movedQuantity: 0.3,
          allocations: [
            {
              sourceLocationId: 'bin-a',
              quantity: 0.1,
              referenceId: 'WO-PICK-wo-1-1:line-1:1',
            },
            {
              sourceLocationId: 'bin-b',
              quantity: 0.2,
              referenceId: 'WO-PICK-wo-1-1:line-1:2',
            },
          ],
        },
      ],
    });
  });

  it('stores the transfer group on the tenant key', async () => {
    const tx = createTx();

    await rememberPickKey(asTx(tx), 'tenant-1', ' key-1 ', 'WO-PICK-wo-1-1');

    expect(tx.httpIdempotencyKey.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        scope: PICK_PARTS_IDEMPOTENCY_SCOPE,
        key: 'key-1',
      },
      data: { resource_id: 'WO-PICK-wo-1-1' },
    });
  });
});
