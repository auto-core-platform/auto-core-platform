import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { HrIdentityService } from './hr-identity.service.js';
import { HrLeavePlannedOrdersService } from './hr-leave-planned-orders.service.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

const EMPLOYEE_ID = '00000000-0000-4000-8000-000000000001';

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1',
    order_number: 'WO-1',
    site_id: 'site-vie',
    site: { name: 'Wien' },
    scheduled_start_at: new Date('2027-02-26T07:00:00.000Z'),
    scheduled_end_at: new Date('2027-03-02T12:00:00.000Z'),
    ...overrides,
  };
}

function build({ role = 'ADMIN', rows = [orderRow()] } = {}) {
  const prisma = {
    employee: { findFirst: vi.fn().mockResolvedValue({ id: EMPLOYEE_ID }) },
    workshopOrder: { findMany: vi.fn().mockResolvedValue(rows) },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'fb', role }),
  };
  const identity = new HrIdentityService(
    prisma as never,
    tenantContext as never,
  );
  vi.spyOn(identity, 'resolveMe').mockResolvedValue({
    id: 'emp-me',
    name: 'Mechaniker',
    role: 'MECHANIC',
    hired_on: null,
    annual_leave_minutes: 0,
  });
  const service = new HrLeavePlannedOrdersService(
    prisma as never,
    tenantContext as never,
    identity,
    {
      loadTenantCalendar: vi
        .fn()
        .mockResolvedValue({ timezone: 'Europe/Vienna' }),
    } as never,
    {
      listAuthorizedSiteIds: vi
        .fn()
        .mockResolvedValue(['site-vie', 'site-grz']),
      tryGetSite: vi.fn().mockResolvedValue({ id: 'site-vie' }),
    } as never,
    allSitesScope(),
  );
  return { service, prisma };
}

const range = { startOn: '2027-03-01', endOn: '2027-05-07' };

describe('HrLeavePlannedOrdersService (AUT-3105)', () => {
  it('queries overlapping open orders of the tenant at authorized sites without a row cap', async () => {
    const { service, prisma } = build();
    await service.listPlannedOrders({ ...range, employeeId: EMPLOYEE_ID });

    const args = prisma.workshopOrder.findMany.mock.calls[0][0];
    expect(args.take).toBeUndefined();
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.status).toEqual({
      in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'],
    });
    // Local days in Vienna (CET on 1 March, CEST after the leave end).
    expect(args.where.scheduled_start_at).toEqual({
      lt: new Date('2027-05-07T22:00:00.000Z'),
    });
    expect(args.where.AND).toEqual([
      {
        OR: [{ site_id: { in: ['site-vie', 'site-grz'] } }, { site_id: null }],
      },
      {
        OR: [
          { mechanic_id: EMPLOYEE_ID },
          {
            tasks: { some: { tenant_id: 't1', mechanic_id: EMPLOYEE_ID } },
          },
        ],
      },
      {
        OR: [
          { scheduled_end_at: { gt: new Date('2027-02-28T23:00:00.000Z') } },
          {
            scheduled_end_at: null,
            scheduled_start_at: { gte: new Date('2027-02-28T23:00:00.000Z') },
          },
        ],
      },
    ]);
  });

  it('names the site and marks orders outside the active site', async () => {
    const { service } = build({
      rows: [
        orderRow(),
        orderRow({
          id: 'o-2',
          order_number: 'WO-2',
          site_id: 'site-grz',
          site: { name: 'Graz' },
        }),
      ],
    });
    const result = await service.listPlannedOrders({
      ...range,
      employeeId: EMPLOYEE_ID,
    });
    expect(
      result.orders.map(({ orderNumber, siteName, otherSite }) => ({
        orderNumber,
        siteName,
        otherSite,
      })),
    ).toEqual([
      { orderNumber: 'WO-1', siteName: 'Wien', otherSite: false },
      { orderNumber: 'WO-2', siteName: 'Graz', otherSite: true },
    ]);
  });

  it('lists the own orders of a mechanic without an employeeId', async () => {
    const { service, prisma } = build({ role: 'MECHANIC', rows: [] });
    await expect(service.listPlannedOrders(range)).resolves.toEqual({
      orders: [],
    });
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
    expect(
      JSON.stringify(prisma.workshopOrder.findMany.mock.calls[0]),
    ).toContain('"mechanic_id":"emp-me"');
  });

  it.each(['MECHANIC', 'SALES'])(
    'forbids %s to read the orders of another employee (403)',
    async (role) => {
      const { service, prisma } = build({ role });
      await expect(
        service.listPlannedOrders({ ...range, employeeId: EMPLOYEE_ID }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects an employee outside the tenant with 404', async () => {
    const { service, prisma } = build();
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.listPlannedOrders({ ...range, employeeId: EMPLOYEE_ID }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.employee.findFirst).toHaveBeenCalledWith({
      where: { id: EMPLOYEE_ID, tenant_id: 't1' },
      select: { id: true },
    });
  });
});
