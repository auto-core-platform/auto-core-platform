import { describe, expect, it, vi } from 'vitest';
import {
  advanceVehicleMileage,
  findLastKnownOdometer,
} from './workshop-odometer.helpers.js';

function makeTx(
  order: unknown,
  vehicle: unknown,
  manualEntry: unknown = null,
  orderAfterEntry: unknown = null,
) {
  return {
    vehicleMileageEntry: {
      findFirst: vi.fn().mockResolvedValue(manualEntry),
    },
    workshopOrder: {
      findFirst: vi.fn((args: { where: object }) =>
        Promise.resolve(
          'odometer_recorded_at' in args.where ? orderAfterEntry : order,
        ),
      ),
    },
    vehicle: {
      findFirst: vi.fn().mockResolvedValue(vehicle),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

describe('findLastKnownOdometer', () => {
  it('prefers the newest order reading and scopes by tenant', async () => {
    const created = new Date('2026-03-14T08:00:00.000Z');
    const tx = makeTx(
      { odometer: 82310, order_number: 'WO-1', updatedAt: created },
      { mileage: 1 },
    );
    const result = await findLastKnownOdometer(tx as never, 't1', 's1', 'v1');
    expect(result).toEqual({
      odometer: 82310,
      recordedAt: created.toISOString(),
      orderNumber: 'WO-1',
      source: 'ORDER',
    });
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          site_id: 's1',
          vehicle_id: 'v1',
        }),
      }),
    );
  });

  it('orders and dates by the last write, so a promoted appointment counts from intake, not booking', async () => {
    const intakeAt = new Date('2026-03-14T08:00:00.000Z');
    const tx = makeTx(
      {
        odometer: 52000,
        order_number: 'WO-2',
        updatedAt: intakeAt,
        createdAt: new Date('2026-01-05T08:00:00.000Z'),
      },
      null,
    );
    const result = await findLastKnownOdometer(tx as never, 't1', 's1', 'v1');
    expect(result.recordedAt).toBe(intakeAt.toISOString());
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { updatedAt: 'desc' } }),
    );
  });

  it('prefers a correction typed in the vehicle file while it is still on the vehicle (AUT-3636)', async () => {
    const at = new Date('2026-03-20T08:00:00.000Z');
    const tx = makeTx(
      { odometer: 1125000, order_number: 'WO-3', updatedAt: at },
      { mileage: 112500 },
      { mileage: 112500, recorded_at: at },
    );
    expect(await findLastKnownOdometer(tx as never, 't1', 's1', 'v1')).toEqual({
      odometer: 112500,
      recordedAt: at.toISOString(),
      orderNumber: null,
      source: 'VEHICLE',
    });
    expect(tx.vehicleMileageEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', vehicle_id: 'v1' },
      }),
    );
  });

  it('ignores a correction that a later reading replaced (AUT-3636)', async () => {
    const at = new Date('2026-03-20T08:00:00.000Z');
    const tx = makeTx(
      { odometer: 113000, order_number: 'WO-4', updatedAt: at },
      { mileage: 113000 },
      { mileage: 112500, recorded_at: at },
    );
    expect(
      (await findLastKnownOdometer(tx as never, 't1', 's1', 'v1')).orderNumber,
    ).toBe('WO-4');
  });

  it('drops a correction once an order reading was taken after it, even with the vehicle value unchanged (AUT-3636)', async () => {
    const at = new Date('2026-03-20T08:00:00.000Z');
    const tx = makeTx(
      { odometer: 100000, order_number: 'WO-5', updatedAt: at },
      { mileage: 112500 },
      { mileage: 112500, recorded_at: at },
      { id: 'o5' },
    );
    expect(
      (await findLastKnownOdometer(tx as never, 't1', 's1', 'v1')).orderNumber,
    ).toBe('WO-5');
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't1',
          site_id: 's1',
          vehicle_id: 'v1',
          odometer_recorded_at: { gt: at },
        },
      }),
    );
  });

  it('falls back to the vehicle record', async () => {
    const tx = makeTx(null, { mileage: 50000 });
    expect(await findLastKnownOdometer(tx as never, 't1', 's1', 'v1')).toEqual({
      odometer: 50000,
      recordedAt: null,
      orderNumber: null,
      source: 'VEHICLE',
    });
  });

  it('returns an empty result without any reading', async () => {
    const tx = makeTx(null, { mileage: null });
    expect(
      (await findLastKnownOdometer(tx as never, 't1', 's1', 'v1')).odometer,
    ).toBeNull();
  });
});

describe('advanceVehicleMileage', () => {
  it('writes the reading tenant-scoped', async () => {
    const tx = makeTx(null, null);
    await advanceVehicleMileage(tx as never, 't1', 'v1', 87450);
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', tenant_id: 't1' },
      data: { mileage: 87450 },
    });
  });

  it('skips when no reading was given', async () => {
    const tx = makeTx(null, null);
    await advanceVehicleMileage(tx as never, 't1', 'v1', undefined);
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });
});
