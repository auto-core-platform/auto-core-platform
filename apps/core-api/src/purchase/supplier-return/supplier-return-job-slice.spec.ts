import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import { dropFromJobSlice, holdForJob } from './supplier-return-job-slice.js';

const decimal = (value: number) => new Prisma.Decimal(value);

/** A transaction holding one order slice of a job with `quantity` ordered and `received` in the tote. */
function transaction(quantity: number, received: number) {
  const ok = () => vi.fn(async () => ({ count: 1 }));
  return {
    partsReservation: {
      findFirst: vi.fn(async () => ({
        id: 'slice',
        quantity: decimal(quantity),
        quantity_received: decimal(received),
        workshop_task_line_item: { id: 'line', workshop_task_id: 'task' },
        requisition_line: null,
      })),
      updateMany: ok(),
      create: vi.fn(async () => ({ id: 'held' })),
    },
    workshopTask: { updateMany: ok() },
    inventoryStock: { findFirst: vi.fn(async () => ({ id: 'stock' })) },
  };
}
type Fake = ReturnType<typeof transaction>;
const asTx = (tx: Fake) => tx as unknown as Prisma.TransactionClient;

const written = (tx: Fake) =>
  (tx.partsReservation.updateMany.mock.calls as unknown[][]).map((call) => {
    const { data } = call[0] as {
      data: { quantity: Prisma.Decimal; status: string };
    };
    return { quantity: Number(data.quantity), status: data.status };
  });

describe('job reservation of complained units', () => {
  it.each([
    [3, { quantity: 3, status: 'STAGED' }],
    [0, { quantity: 3, status: 'ORDERED' }],
  ])(
    'takes a unit off the slice when %i are already there',
    async (received, expected) => {
      const tx = transaction(4, received);

      await dropFromJobSlice(asTx(tx), 'tenant', 'item', decimal(1));

      expect(written(tx)).toEqual([expected]);
    },
  );

  it('closes a slice that waits for nothing else', async () => {
    const tx = transaction(1, 0);

    await dropFromJobSlice(asTx(tx), 'tenant', 'item', decimal(1));

    expect(written(tx)).toEqual([{ quantity: 0, status: 'CANCELLED' }]);
  });

  it('holds accepted units for the job and reserves them', async () => {
    const tx = transaction(4, 3);
    const reserveOnHand = vi.fn(async () => undefined);

    await holdForJob(
      asTx(tx),
      { reserveOnHand } as unknown as AtpService,
      { tenantId: 'tenant', siteId: 'site' },
      {
        orderLineId: 'item',
        catalogItemId: 'part',
        locationId: 'bin',
        quantity: decimal(2),
      },
    );

    expect(tx.partsReservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'ON_HAND',
          quantity: decimal(1),
          location_id: 'bin',
        }),
      }),
    );
    expect(reserveOnHand).toHaveBeenCalledWith(
      { stockId: 'stock', quantity: decimal(1), siteId: 'site' },
      expect.anything(),
    );
  });
});
