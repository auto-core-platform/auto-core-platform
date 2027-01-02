import { describe, expect, it, vi } from 'vitest';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import { captureCancelSnapshot } from './workshop-order-cancel-snapshot.js';

const reservation = (
  id: string,
  status: PartsReservationStatus,
  amounts: { quantity: number; consumed: number; returned?: number },
) => ({
  id,
  status,
  quantity: new Prisma.Decimal(amounts.quantity),
  quantity_consumed: new Prisma.Decimal(amounts.consumed),
  quantity_returned: new Prisma.Decimal(amounts.returned ?? 0),
  workshop_task_line_item: {
    id: `line-${id}`,
    workshop_task_id: 'task-1',
    catalog_item_id: 'cat-1',
    description: 'Zündkerze',
    quantity: new Prisma.Decimal(amounts.quantity),
    part_execution_status: 'CONSUMED',
    line_discount_value: null,
    catalog_item: { unit: 'pcs' },
  },
});

async function reservedByLine(
  rows: ReturnType<typeof reservation>[],
  returnedReservationIds: string[],
) {
  const findMany = vi.fn(
    ({
      where,
    }: {
      where: { OR: [{ status: { in: string[] } }, { id: { in: string[] } }] };
    }) =>
      Promise.resolve(
        rows.filter(
          (row) =>
            where.OR[0].status.in.includes(row.status) ||
            where.OR[1].id.in.includes(row.id),
        ),
      ),
  );
  const tx = {
    partsReservation: { findMany },
    vehicleNotice: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const snapshot = await captureCancelSnapshot(tx as never, {
    tenantId: 'tenant-1',
    orderId: 'wo-1',
    status: 'INTAKE',
    rescheduleNoticeFrom: null,
    withdrawnEstimates: false,
    customerNotified: false,
    returnedReservationIds,
  });
  return Object.fromEntries(
    snapshot.lines.map((line) => [line.id, line.reserved]),
  );
}

describe('captureCancelSnapshot with issued parts (AUT-4826)', () => {
  it('holds a returned issue again, but not one that stays issued', async () => {
    await expect(
      reservedByLine(
        [
          reservation('back', PartsReservationStatus.FULFILLED, {
            quantity: 2,
            consumed: 2,
          }),
          reservation('stays', PartsReservationStatus.FULFILLED, {
            quantity: 2,
            consumed: 2,
          }),
        ],
        ['back'],
      ),
    ).resolves.toEqual({ 'line-back': '2' });
  });

  it('counts the open rest of an active slice, but not the released rest of a cancelled one', async () => {
    await expect(
      reservedByLine(
        [
          reservation('active', PartsReservationStatus.STAGED, {
            quantity: 4,
            consumed: 2,
          }),
          reservation('released', PartsReservationStatus.CANCELLED, {
            quantity: 3,
            consumed: 1,
          }),
        ],
        ['active', 'released'],
      ),
    ).resolves.toEqual({ 'line-active': '4', 'line-released': '1' });
  });
});
