import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { reserveReceivedForJob } from './stock-transfer-job-reservation.js';

const decimal = (value: string) => new Prisma.Decimal(value);

async function reserve(unit: string, needed: string) {
  const reserveOnHand = vi.fn<() => Promise<void>>().mockResolvedValue();
  const tx = {
    workshopTaskLineItem: {
      findMany: vi
        .fn<() => Promise<unknown[]>>()
        .mockResolvedValue([
          {
            id: 'line-1',
            quantity: decimal(needed),
            workshop_task_id: 'task-1',
          },
        ]),
    },
    inventoryStock: {
      findFirst: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        id: 'stock-1',
        quantity_on_hand: decimal('2'),
        quantity_reserved: decimal('0'),
        catalog_item: { unit },
      }),
    },
    partsReservation: {
      findMany: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
      create: vi.fn<() => Promise<unknown>>().mockResolvedValue({}),
    },
    workshopTask: {
      updateMany: vi.fn<() => Promise<unknown>>().mockResolvedValue({}),
    },
  };
  const result = await reserveReceivedForJob(
    tx as never,
    { reserveOnHand } as never,
    'tenant-1',
    {
      workshopOrderId: 'order-1',
      workshopOrderNumber: 'WO-1',
      siteId: 'site-1',
      skipped: null,
    },
    [{ catalogItemId: 'item-1', quantity: 2, locationId: 'bin-1' }],
  );
  return { reservedQty: result?.reservedQty, reserveOnHand };
}

describe('reserveReceivedForJob (AUT-3546)', () => {
  it.each([
    ['pcs', '1.5', '1'],
    ['set', '1.5', '1'],
    ['l', '1.5', '1.5'],
    ['pcs', '0.5', '0'],
  ])(
    'WHEN the unit is %s and %s is open THEN %s is reserved',
    async (unit, needed, expected) => {
      const { reservedQty, reserveOnHand } = await reserve(unit, needed);

      expect(reservedQty).toBe(expected);
      expect(reserveOnHand).toHaveBeenCalledTimes(expected === '0' ? 0 : 1);
    },
  );
});
