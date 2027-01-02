import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { findVehicleOpenOrders } from './workshop-vehicle-open-orders.helpers.js';

const SCOPE = { tenantId: 't1', siteId: 'graz', vehicleId: 'v1' };

function prismaReturning(rows: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  return { findMany, prisma: { workshopOrder: { findMany } } as never };
}

describe('findVehicleOpenOrders (AUT-4029)', () => {
  it('limits the read to the tenant, the vehicle and the sites the caller may use', async () => {
    const { findMany, prisma } = prismaReturning([]);
    await findVehicleOpenOrders(prisma, SCOPE, async () => ['graz', 'wien']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          vehicle_id: 'v1',
          site_id: { in: ['graz', 'wien'] },
        }),
      }),
    );
  });

  it('names the site and marks the active one', async () => {
    const row = (id: string, siteId: string, name: string) => ({
      id,
      order_number: `WO-${id}`,
      status: WorkshopOrderStatus.INTAKE,
      site_id: siteId,
      site: { name },
    });
    const { prisma } = prismaReturning([
      row('1', 'graz', 'Graz'),
      row('2', 'wien', 'Wien'),
    ]);
    const result = await findVehicleOpenOrders(prisma, SCOPE, async () => [
      'graz',
      'wien',
    ]);
    expect(result.orders).toEqual([
      {
        id: '1',
        orderNumber: 'WO-1',
        status: 'INTAKE',
        siteName: 'Graz',
        activeSite: true,
      },
      {
        id: '2',
        orderNumber: 'WO-2',
        status: 'INTAKE',
        siteName: 'Wien',
        activeSite: false,
      },
    ]);
  });
});
