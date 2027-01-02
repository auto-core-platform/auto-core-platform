import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import {
  MechanicVehicleFileService,
  toVehicleVisit,
} from './mechanic-vehicle-file.service.js';

const MECHANIC_ID = 'mechanic-1';

function build(
  overrides: { mechanicId?: string; siteId?: string; orders?: unknown[] } = {},
) {
  const prisma = {
    workshopTask: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'task-1',
        mechanic_id: overrides.mechanicId ?? MECHANIC_ID,
        bay_id: null,
        workshop_order: {
          id: 'order-1',
          vehicle_id: 'vehicle-1',
          mechanic_id: null,
          bay_id: null,
          site_id: overrides.siteId ?? 'site-1',
          status: 'IN_PROGRESS',
          aborted_at: null,
        },
      }),
    },
    vehicle: {
      findFirst: vi.fn().mockResolvedValue({
        engine_code: null,
        first_registration_date: null,
        fuel_type: null,
        power_kw: null,
      }),
    },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue(overrides.orders ?? []),
    },
  };
  const service = new MechanicVehicleFileService(
    prisma as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    { memberSiteIds: () => Promise.resolve(['site-1']) } as never,
  );
  return { service, prisma };
}

const order = (n: number) => ({
  id: `order-old-${n}`,
  createdAt: new Date(Date.UTC(2020, 0, n)),
  scheduled_start_at: null,
  odometer: n,
  tasks: [],
});

describe('MechanicVehicleFileService', () => {
  it('returns empty values when the vehicle has no data and no earlier visit', async () => {
    const { service, prisma } = build();

    await expect(
      service.getVehicleFile(MECHANIC_ID, 'task-1'),
    ).resolves.toEqual({
      engineCode: null,
      firstRegistrationDate: null,
      fuelType: null,
      powerKw: null,
      visits: [],
    });
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          vehicle_id: 'vehicle-1',
          site_id: { in: ['site-1'] },
          id: { not: 'order-1' },
        }),
      }),
    );
  });

  it('keeps the five newest visits by visit date', async () => {
    const booked = {
      ...order(1),
      scheduled_start_at: new Date(Date.UTC(2021, 0, 1)),
    };
    const { service } = build({
      orders: [order(7), order(6), order(5), order(4), order(3), booked],
    });

    const file = await service.getVehicleFile(MECHANIC_ID, 'task-1');

    expect(file.visits.map((visit) => visit.odometer)).toEqual([1, 7, 6, 5, 4]);
  });

  it.each([
    ['a task of another mechanic', { mechanicId: 'mechanic-2' }],
    ['a task at a foreign site', { siteId: 'site-2' }],
  ])('answers 404 for %s without reading the vehicle', async (_name, task) => {
    const { service, prisma } = build(task);

    await expect(
      service.getVehicleFile(MECHANIC_ID, 'task-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vehicle.findFirst).not.toHaveBeenCalled();
    expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('lists each work text once', () => {
    const visit = toVehicleVisit({
      ...order(1),
      tasks: [
        {
          title: 'Oil change',
          line_items: [
            { description: 'Oil change' },
            { description: 'Replace filter' },
          ],
        },
      ],
    });

    expect(visit.work).toEqual(['Oil change', 'Replace filter']);
  });
});
