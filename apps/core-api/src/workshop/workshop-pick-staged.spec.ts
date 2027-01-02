import { describe, expect, it, vi } from 'vitest';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadStagedBoxes } from './workshop-pick-staged.js';

const NOW = new Date('2026-03-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

const order = (id: string, orderNumber: string, toteId: string) => ({
  id,
  order_number: orderNumber,
  staging_location_id: toteId,
  stagingLocation: { code: `TOTE-${id}`, name: `Kiste ${id}` },
  mechanic: { name: 'Max Muster' },
});

const booking = (orderId: string, createdAt: Date, firstName: string) => ({
  createdAt,
  created_by: { firstName, lastName: 'Teile', employees: [] },
  parts_reservation: {
    workshop_task_line_item: {
      workshop_task: { workshop_order_id: orderId },
    },
  },
});

function makePrisma(orders: unknown[], bookings: unknown[] = []) {
  const findOrders = vi.fn().mockResolvedValue(orders);
  const findBookings = vi.fn().mockResolvedValue(bookings);
  return {
    findOrders,
    findBookings,
    prisma: asFake<PrismaService>({
      workshopOrder: asFake<PrismaService['workshopOrder']>({
        findMany: findOrders,
      }),
      inventoryTransaction: asFake<PrismaService['inventoryTransaction']>({
        findMany: findBookings,
      }),
    }),
  };
}

describe('staged boxes (AUT-4092)', () => {
  it('returns box, mechanic, last booking and person, longest standing first, and marks boxes over 2 days', async () => {
    const { prisma } = makePrisma(
      [order('new', 'WO-2', 't2'), order('old', 'WO-1', 't1')],
      // Newest first, as the query orders them.
      [
        booking('new', daysAgo(1), 'Nina'),
        booking('old', daysAgo(3), 'Otto'),
        booking('old', daysAgo(5), 'Earlier'),
      ],
    );

    const boxes = await loadStagedBoxes(prisma, 'tenant-1', 'site-1', NOW);

    expect(boxes).toEqual([
      {
        orderId: 'old',
        orderNumber: 'WO-1',
        toteCode: 'TOTE-old',
        toteName: 'Kiste old',
        mechanicName: 'Max Muster',
        stagedAt: daysAgo(3),
        stagedByName: 'Otto Teile',
        overdue: true,
      },
      expect.objectContaining({ orderId: 'new', overdue: false }),
    ]);
  });

  it('marks a box only after more than 2 days', async () => {
    const { prisma } = makePrisma(
      [order('edge', 'WO-3', 't3')],
      [booking('edge', daysAgo(2), 'Nina')],
    );

    const [box] = await loadStagedBoxes(prisma, 'tenant-1', 'site-1', NOW);

    expect(box.overdue).toBe(false);
  });

  it('scopes both queries by tenant and site and keeps only boxes that still hold parts', async () => {
    const { prisma, findOrders, findBookings } = makePrisma([
      order('a', 'WO-4', 't4'),
    ]);

    await loadStagedBoxes(prisma, 'tenant-1', 'site-1', NOW);

    const holdsParts = { tenant_id: 'tenant-1', quantity_staged: { gt: 0 } };
    expect(findOrders.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      tasks: {
        some: {
          line_items: {
            some: { parts_reservations: { some: holdsParts } },
          },
        },
      },
    });
    expect(findBookings.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      parts_reservation: holdsParts,
    });
  });

  it('returns nothing and reads no ledger when no box holds parts', async () => {
    const { prisma, findBookings } = makePrisma([]);

    await expect(
      loadStagedBoxes(prisma, 'tenant-1', 'site-1', NOW),
    ).resolves.toEqual([]);
    expect(findBookings).not.toHaveBeenCalled();
  });
});
