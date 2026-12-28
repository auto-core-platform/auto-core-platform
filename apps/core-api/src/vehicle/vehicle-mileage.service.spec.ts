import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { VehicleMileageService } from './vehicle-mileage.service.js';

const fn = (value: unknown) =>
  jest.fn<(args?: unknown) => Promise<unknown>>().mockResolvedValue(value);

function setup(mileage: number | null | 'missing') {
  const prisma = {
    vehicle: {
      findFirst: fn(mileage === 'missing' ? null : { mileage }),
      updateMany: fn({ count: 1 }),
    },
    vehicleMileageEntry: { findMany: fn([]), create: fn({}) },
    workshopOrder: {
      findMany: fn([
        {
          odometer: 112500,
          order_number: 'WO-2026-0071',
          odometer_recorded_at: new Date('2026-03-20T08:00:00.000Z'),
          // A later edit of the order (handover) must not move the reading.
          updatedAt: new Date('2026-03-27T08:00:00.000Z'),
        },
      ]),
    },
    workshopOrderVisit: {
      findMany: fn([
        {
          left_at: new Date('2026-02-01T08:00:00.000Z'),
          left_odometer: 110000,
          returned_at: null,
          returned_odometer: null,
          workshop_order: { order_number: 'WO-2026-0050' },
        },
      ]),
    },
    loanerBooking: {
      findMany: fn([
        {
          handed_over_at: new Date('2026-01-01T08:00:00.000Z'),
          odometer_out: 100000,
          returned_at: new Date('2026-01-02T08:00:00.000Z'),
          odometer_in: 100100,
        },
      ]),
    },
    $transaction: jest.fn(
      async (run: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
        run(prisma),
    ),
  };
  const service = new VehicleMileageService(
    prisma as never,
    { getTenantId: fn('t1') } as never,
    { listAuthorizedSiteIds: fn(['s1']) } as never,
  );
  return { prisma, service };
}

describe('VehicleMileageService (AUT-3636)', () => {
  it('returns the value with date and order, and earlier readings newest first', async () => {
    const { service, prisma } = setup(112500);

    const result = await service.read('v1');

    expect(result.current).toEqual({
      mileage: 112500,
      recordedAt: '2026-03-20T08:00:00.000Z',
      source: 'ORDER',
      orderNumber: 'WO-2026-0071',
    });
    expect(result.history.map((entry) => entry.mileage)).toEqual([
      112500, 110000, 100100, 100000,
    ]);
    for (const query of [
      prisma.vehicle.findFirst,
      prisma.vehicleMileageEntry.findMany,
      prisma.workshopOrder.findMany,
      prisma.workshopOrderVisit.findMany,
      prisma.loanerBooking.findMany,
    ]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 't1' }),
        }),
      );
    }
  });

  it('shows a value without a dated reading as from the vehicle record', async () => {
    const { service } = setup(50000);

    expect((await service.read('v1')).current).toEqual({
      mileage: 50000,
      recordedAt: null,
      source: 'VEHICLE',
      orderNumber: null,
    });
  });

  it('has no current value for a car without a reading', async () => {
    const { service } = setup(null);

    expect((await service.read('v1')).current).toBeNull();
  });

  it('refuses a lower reading until it is confirmed', async () => {
    const { service, prisma } = setup(112500);

    await expect(
      service.record('v1', { mileage: 90000 }),
    ).rejects.toMatchObject({
      response: {
        code: 'VEHICLE_MILEAGE_LOWER',
        previousMileage: '112500',
      },
    });
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(prisma.vehicleMileageEntry.create).not.toHaveBeenCalled();
  });

  it('writes a confirmed lower reading with a tenant-scoped history entry', async () => {
    const { service, prisma } = setup(112500);

    await service.record('v1', { mileage: 90000, confirmLower: true });

    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', tenant_id: 't1', mileage: 112500 },
      data: { mileage: 90000 },
    });
    expect(prisma.vehicleMileageEntry.create).toHaveBeenCalledWith({
      data: { tenant_id: 't1', vehicle_id: 'v1', mileage: 90000 },
    });
  });

  it('reports a conflict when the value changed meanwhile', async () => {
    const { service, prisma } = setup(112500);
    prisma.vehicle.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.record('v1', { mileage: 120000 })).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.vehicleMileageEntry.create).not.toHaveBeenCalled();
  });

  it('answers not found for a vehicle of another tenant', async () => {
    const { service } = setup('missing');

    await expect(service.read('v1')).rejects.toThrow(NotFoundException);
  });
});
