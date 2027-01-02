import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  handOverOpenOrders,
  listHandoverSites,
  restoreHandedOverOrders,
} from './employee-handover.js';

const schedule = (siteId: string) => [{ site_id: siteId, days: [] }];

function mockDb(orders: { id: string; site_id: string | null }[] = []) {
  return {
    site: {
      findFirst: vi.fn().mockResolvedValue({ name: 'Wien', timezone: null }),
      findMany: vi.fn().mockResolvedValue([
        { id: 'graz', name: 'Graz' },
        { id: 'wien', name: 'Wien' },
      ]),
    },
    employee: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'w', workSchedules: schedule('wien') },
        { id: 'g', workSchedules: schedule('graz') },
        { id: 'any', workSchedules: [] },
      ]),
    },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue(orders),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

const run = (
  db: ReturnType<typeof mockDb>,
  target: Partial<Parameters<typeof handOverOpenOrders>[1]>,
) =>
  handOverOpenOrders(db as never, {
    tenantId: 't',
    employeeId: 'e',
    siteIds: ['wien', 'graz'],
    ...target,
  });

describe('employee handover', () => {
  it('lists each order site with the mechanics who work there, tenant scoped', async () => {
    const db = mockDb();

    const sites = await listHandoverSites(db as never, 't', [
      'wien',
      'graz',
      'wien',
      null,
    ]);

    expect(sites).toEqual([
      { siteId: 'graz', name: 'Graz', mechanicIds: ['g', 'any'] },
      { siteId: 'wien', name: 'Wien', mechanicIds: ['w', 'any'] },
    ]);
    expect(db.site.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't', id: { in: ['wien', 'graz'] } },
      }),
    );
    expect(db.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't',
          is_active: true,
          OR: [{ plannable: true }, { plannable: null, role: 'MECHANIC' }],
        },
      }),
    );
  });

  it('lists no sites when no order has one', async () => {
    const db = mockDb();

    expect(await listHandoverSites(db as never, 't', [null])).toEqual([]);
    expect(db.site.findMany).not.toHaveBeenCalled();
  });

  it('rejects a mechanic of another site and moves nothing', async () => {
    const db = mockDb([{ id: 'o1', site_id: 'wien' }]);

    const error = await run(db, { reassignTo: 'g' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      {
        code: 'EMPLOYEE_HANDOVER_MECHANIC_NOT_AT_SITE',
        siteName: 'Wien',
      },
    );
    expect(db.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('rejects one mechanic for orders of two sites', async () => {
    const db = mockDb([
      { id: 'o1', site_id: 'wien' },
      { id: 'o2', site_id: 'graz' },
    ]);

    await expect(run(db, { reassignTo: 'w' })).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(db.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('hands the orders of each site to its own mechanic', async () => {
    const db = mockDb([
      { id: 'o1', site_id: 'wien' },
      { id: 'o2', site_id: 'graz' },
      { id: 'o3', site_id: null },
    ]);

    const ids = await run(db, {
      bySite: [
        { siteId: 'wien', mechanicId: 'w' },
        { siteId: 'graz', mechanicId: 'g' },
        { siteId: null, mechanicId: null },
      ],
    });

    expect(ids).toEqual(['o1', 'o2', 'o3']);
    expect(db.workshopOrder.updateMany.mock.calls).toEqual(
      [
        ['o1', 'w'],
        ['o2', 'g'],
        ['o3', null],
      ].map(([orderId, mechanicId]) => [
        {
          where: { id: { in: [orderId] }, tenant_id: 't', mechanic_id: 'e' },
          data: { mechanic_id: mechanicId },
        },
      ]),
    );
  });

  it('rejects a per-site handover that misses a site of the orders', async () => {
    const db = mockDb([{ id: 'o1', site_id: 'wien' }]);

    await expect(
      run(db, { bySite: [{ siteId: 'graz', mechanicId: 'g' }] }),
    ).rejects.toThrow(ConflictException);
    expect(db.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('gives back the orders of each site from its own mechanic', async () => {
    const db = mockDb();

    const restored = await restoreHandedOverOrders(db as never, {
      tenantId: 't',
      employeeId: 'e',
      siteIds: ['wien', 'graz'],
      orderIds: ['o1', 'o2'],
      fromBySite: [
        { siteId: 'wien', mechanicId: 'w' },
        { siteId: 'graz', mechanicId: 'g' },
      ],
    });

    expect(restored).toBe(2);
    expect(db.workshopOrder.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: { in: ['o1', 'o2'] },
        tenant_id: 't',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        site_id: 'graz',
        mechanic_id: 'g',
      },
      data: { mechanic_id: 'e' },
    });
  });
});
