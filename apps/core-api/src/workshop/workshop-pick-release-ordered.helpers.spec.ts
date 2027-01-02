import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import { releaseOrderedLineReservations } from './workshop-pick-release-ordered.helpers.js';

const TENANT = 'tenant-1';

function slice(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res-1',
    status: PartsReservationStatus.ORDERED,
    quantity: new Prisma.Decimal(4),
    quantity_received: new Prisma.Decimal(0),
    quantity_consumed: new Prisma.Decimal(0),
    quantity_returned: new Prisma.Decimal(0),
    quantity_staged: new Prisma.Decimal(0),
    purchase_order_item_id: 'poi-1',
    detached_at: null,
    requisition_line: { requisition_id: 'req-1' },
    ...overrides,
  };
}

function arrange(reservations: ReturnType<typeof slice>[], line: unknown = {
  id: 'line-1',
  workshop_task_id: 'task-1',
}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    workshopTaskLineItem: { findFirst: vi.fn().mockResolvedValue(line) },
    partsReservation: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(reservations.map(({ id }) => ({ id })))
        .mockResolvedValueOnce(reservations),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    partsRequisitionLine: { findMany: vi.fn().mockResolvedValue([]) },
    partsRequisition: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  return tx;
}

describe('releaseOrderedLineReservations (AUT-2762)', () => {
  it('detaches the ordered slice and reports the released quantity', async () => {
    const tx = arrange([slice()]);

    const released = await releaseOrderedLineReservations(
      tx as never,
      TENANT,
      'site-1',
      'wo-1',
      'line-1',
    );

    expect(released.toString()).toBe('4');
    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT,
          id: 'res-1',
        }),
        data: expect.objectContaining({
          status: PartsReservationStatus.CANCELLED,
          detached_at: expect.any(Date),
        }),
      }),
    );
    expect(tx.workshopTaskLineItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT,
          workshop_task: expect.objectContaining({
            workshop_order: expect.objectContaining({
              id: 'wo-1',
              tenant_id: TENANT,
              site_id: 'site-1',
            }),
          }),
        }),
      }),
    );
  });

  it('releases nothing when no slice is bound', async () => {
    const tx = arrange([]);

    const released = await releaseOrderedLineReservations(
      tx as never,
      TENANT,
      'site-1',
      'wo-1',
      'line-1',
    );

    expect(released.toString()).toBe('0');
    expect(tx.partsReservation.updateMany).not.toHaveBeenCalled();
  });

  it('keeps a partly received slice bound', async () => {
    const tx = arrange([slice({ quantity_received: new Prisma.Decimal(1) })]);

    const released = await releaseOrderedLineReservations(
      tx as never,
      TENANT,
      'site-1',
      'wo-1',
      'line-1',
    );

    expect(released.toString()).toBe('0');
    expect(tx.partsReservation.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a line outside the order or site', async () => {
    const tx = arrange([], null);

    await expect(
      releaseOrderedLineReservations(
        tx as never,
        TENANT,
        'site-1',
        'wo-1',
        'line-x',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
