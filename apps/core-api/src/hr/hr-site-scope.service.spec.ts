import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { HrSiteScopeService } from './hr-site-scope.service.js';

const day = (offset: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);
};
const version = (employee: string, site: string | null, offset: number) => ({
  employee_id: employee,
  site_id: site,
  effective_from: day(offset),
});

/** `vie` and `grz` are open, `old` is closed. */
const SCHEDULES = [
  version('vienna', 'vie', -100),
  version('graz', 'grz', -100),
  version('closed', 'old', -100),
  version('anySite', null, -100),
  version('movedToGraz', 'vie', -100),
  version('movedToGraz', 'grz', -10),
  version('movesLater', 'vie', -100),
  version('movesLater', 'grz', 10),
  version('startsLater', 'grz', 10),
];
const EMPLOYEES = [
  ...new Set(SCHEDULES.map((row) => row.employee_id)),
  'noSchedule',
];

function setup(authorized: string[], me: string | null = null) {
  const only = (id: string | undefined) => (row: string) => !id || row === id;
  const prisma = {
    site: {
      findMany: vi.fn().mockResolvedValue([{ id: 'vie' }, { id: 'grz' }]),
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    employee: {
      findMany: vi.fn(({ where }: { where: { id?: string } }) =>
        Promise.resolve(EMPLOYEES.filter(only(where.id)).map((id) => ({ id }))),
      ),
    },
    employeeWorkSchedule: {
      findMany: vi.fn(({ where }: { where: { employee_id?: string } }) =>
        Promise.resolve(
          SCHEDULES.filter((row) => only(where.employee_id)(row.employee_id)),
        ),
      ),
    },
  };
  const service = new HrSiteScopeService(
    prisma as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
    { listAuthorizedSiteIds: vi.fn().mockResolvedValue(authorized) } as never,
    { findMyEmployeeId: vi.fn().mockResolvedValue(me) } as never,
  );
  return { prisma, service };
}

describe('HrSiteScopeService (AUT-4928)', () => {
  it('takes the site of the schedule in force today, before the first one that first one', async () => {
    const { service } = setup(['vie']);
    await expect(service.employeeFilter()).resolves.toEqual({
      in: ['vienna', 'anySite', 'movesLater', 'noSchedule'],
    });
  });

  it('gives the new site an employee who moved there', async () => {
    const { service } = setup(['grz']);
    await expect(service.employeeFilter()).resolves.toEqual({
      in: ['graz', 'anySite', 'movedToGraz', 'startsLater', 'noSchedule'],
    });
  });

  it('always includes the caller', async () => {
    const { service } = setup(['vie'], 'graz');
    await expect(service.employeeFilter('graz')).resolves.toEqual({
      in: ['graz'],
    });
    await expect(service.assertEmployee('graz')).resolves.toBeUndefined();
  });

  it('does not limit a caller of all active sites, so staff of a closed site stays visible', async () => {
    const { prisma, service } = setup(['vie', 'grz']);
    await expect(service.employeeFilter()).resolves.toBeUndefined();
    await expect(service.employeeFilter('closed')).resolves.toBe('closed');
    await expect(service.assertEmployee('closed')).resolves.toBeUndefined();
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it.each(['graz', 'closed'])(
    'answers 404 for %s to a caller of another site',
    async (employeeId) => {
      const { service } = setup(['vie']);
      await expect(service.assertEmployee(employeeId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    },
  );

  it('names the first foreign employee of several with the given error', async () => {
    const { service } = setup(['vie']);
    await expect(
      service.assertEmployees(['vienna', 'graz'], (id) => new Error(id)),
    ).rejects.toThrow('graz');
    await expect(
      service.assertEmployees(['vienna', 'noSchedule']),
    ).resolves.toBeUndefined();
  });

  it('reads employees and schedules of the own tenant only', async () => {
    const { prisma, service } = setup(['vie']);
    await service.employeeFilter('graz');
    expect(prisma.employee.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      id: 'graz',
    });
    expect(prisma.employeeWorkSchedule.findMany.mock.calls[0][0].where).toEqual(
      { tenant_id: 'tenant-1', employee_id: 'graz' },
    );
  });
});
