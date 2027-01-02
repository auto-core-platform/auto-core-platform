import { describe, expect, it, vi } from 'vitest';
import {
  loadShelfReturns,
  shelfReturnReason,
  TYRE_SHELF_RETURN_MAX_ROWS,
  withPreparedSince,
} from './tyre-set-staging.read.js';

const SCOPE = { tenantId: 't1', siteId: 's1' };
const ZONE = 'Europe/Vienna';
const TICK = new Date('2030-03-04T14:00:00Z');
const PLANNED = new Date('2030-03-05T08:00:00Z');

function preparation(overrides: {
  setId?: string;
  orderId?: string;
  status?: string;
  start?: Date | null;
  preparedAt?: Date;
}) {
  return {
    tyre_set_id: overrides.setId ?? 'set-1',
    workshop_order_id: overrides.orderId ?? 'order-1',
    prepared_at: overrides.preparedAt ?? TICK,
    prepared_for_start_at: PLANNED,
    workshop_order: {
      order_number: 'WO-1',
      status: overrides.status ?? 'CANCELLED',
      scheduled_start_at:
        overrides.start === undefined ? PLANNED : overrides.start,
      vehicle: { plate: 'W-TEST1' },
    },
    tyre_set: {
      label: 'Winter',
      bin_label: 'P-01',
      location: { code: 'RL-A' },
    },
  };
}

function reader(rows: unknown[]) {
  return {
    tyreSetPreparation: { findMany: vi.fn().mockResolvedValue(rows) },
  };
}

describe('shelfReturnReason (AUT-4198)', () => {
  it.each([
    ['CANCELLED', PLANNED, 'CANCELLED'],
    ['SCHEDULED', new Date('2030-03-12T08:00:00Z'), 'MOVED'],
    ['SCHEDULED', null, 'MOVED'],
    // Same local day or earlier: the wheels are still needed.
    ['SCHEDULED', new Date('2030-03-05T15:00:00Z'), null],
    ['INTAKE', new Date('2030-03-04T08:00:00Z'), null],
    ['IN_PROGRESS', new Date('2030-03-12T08:00:00Z'), null],
    ['COMPLETED', PLANNED, 'FINISHED'],
    ['INVOICED', PLANNED, 'FINISHED'],
  ] as const)('%s starting %s gives %s', (status, start, expected) => {
    expect(
      shelfReturnReason(PLANNED, { status, scheduled_start_at: start }, ZONE),
    ).toBe(expected);
  });

  it('compares local days, so a move across Vienna midnight counts', () => {
    const order = {
      status: 'SCHEDULED' as const,
      scheduled_start_at: new Date('2030-03-05T23:30:00Z'),
    };
    expect(shelfReturnReason(PLANNED, order, ZONE)).toBe('MOVED');
    expect(shelfReturnReason(PLANNED, order, 'UTC')).toBeNull();
  });
});

describe('loadShelfReturns (AUT-4198)', () => {
  it('lists a cancelled order with rack and bin, scoped to tenant and site', async () => {
    const prisma = reader([preparation({})]);

    await expect(
      loadShelfReturns(prisma as never, SCOPE, ZONE),
    ).resolves.toEqual([
      {
        tyreSetId: 'set-1',
        workshopOrderId: 'order-1',
        orderNumber: 'WO-1',
        plate: 'W-TEST1',
        setLabel: 'Winter',
        locationCode: 'RL-A',
        binLabel: 'P-01',
        preparedAt: TICK.toISOString(),
        reason: 'CANCELLED',
      },
    ]);
    expect(
      prisma.tyreSetPreparation.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      tenant_id: 't1',
      site_id: 's1',
      unprepared_at: null,
      tyre_set: { tenant_id: 't1', status: 'IN_STORAGE' },
    });
  });

  it('is empty without prepared sets', async () => {
    await expect(
      loadShelfReturns(reader([]) as never, SCOPE, ZONE),
    ).resolves.toEqual([]);
  });

  it('leaves out a set that another booked order still needs', async () => {
    const prisma = reader([
      preparation({}),
      preparation({ orderId: 'order-2', status: 'SCHEDULED' }),
    ]);

    await expect(
      loadShelfReturns(prisma as never, SCOPE, ZONE),
    ).resolves.toEqual([]);
  });

  it.each(['COMPLETED', 'INVOICED'])(
    'lets no %s order hide the return of a later cancelled one',
    async (status) => {
      const prisma = reader([
        preparation({ status }),
        preparation({ orderId: 'order-2', status: 'CANCELLED' }),
      ]);

      await expect(
        loadShelfReturns(prisma as never, SCOPE, ZONE),
      ).resolves.toEqual([
        expect.objectContaining({
          workshopOrderId: 'order-2',
          reason: 'CANCELLED',
        }),
      ]);
    },
  );

  it('lists an order stopped with billed time (COMPLETED) with the set still stored', async () => {
    const prisma = reader([preparation({ status: 'COMPLETED' })]);

    await expect(
      loadShelfReturns(prisma as never, SCOPE, ZONE),
    ).resolves.toEqual([expect.objectContaining({ reason: 'FINISHED' })]);
  });

  it('caps the listed returns', async () => {
    const prisma = reader(
      Array.from({ length: TYRE_SHELF_RETURN_MAX_ROWS + 1 }, (_, index) =>
        preparation({ setId: `set-${index}` }),
      ),
    );

    await expect(
      loadShelfReturns(prisma as never, SCOPE, ZONE),
    ).resolves.toHaveLength(TYRE_SHELF_RETURN_MAX_ROWS);
  });
});

describe('withPreparedSince (AUT-4198)', () => {
  it('marks only the prepared stored set, with the first tick', async () => {
    const prisma = reader([
      preparation({}),
      preparation({
        orderId: 'order-2',
        preparedAt: new Date('2030-03-04T16:00:00Z'),
      }),
    ]);
    const sets = [
      { id: 'set-1', status: 'IN_STORAGE' },
      { id: 'set-2', status: 'IN_STORAGE' },
      { id: 'set-3', status: 'ON_VEHICLE' },
    ];

    const result = await withPreparedSince(
      prisma as never,
      SCOPE,
      sets as never,
    );

    expect(result).toEqual([
      { ...sets[0], preparedSince: TICK.toISOString() },
      sets[1],
      sets[2],
    ]);
    expect(
      prisma.tyreSetPreparation.findMany.mock.calls[0][0].where.tyre_set_id,
    ).toEqual({ in: ['set-1', 'set-2'] });
  });
});
