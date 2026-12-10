import { UnprocessableEntityException } from '@nestjs/common';
import {
  assertAssignableBoardResources,
  worksAtSite,
} from './workshop-board-assign.helpers.js';

function txWith(schedules: { site_id: string | null }[] | null) {
  return {
    site: {
      findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    employee: {
      findFirst: jest.fn().mockResolvedValue(
        schedules === null
          ? null
          : {
              id: 'm1',
              role: 'MECHANIC',
              is_active: true,
              workSchedules: schedules,
            },
      ),
    },
    bay: { findFirst: jest.fn() },
  };
}

async function assign(tx: ReturnType<typeof txWith>, mechanicId: string | null) {
  return assertAssignableBoardResources({
    tx: tx as never,
    tenantId: 't1',
    siteId: 's1',
    mechanicId,
  });
}

describe('worksAtSite (AUT-1858)', () => {
  it.each([
    ['current version at the site', [{ site_id: 's1' }], true],
    ['current version at another site', [{ site_id: 's2' }], false],
    ['current version without a site (all sites)', [{ site_id: null }], true],
    ['no version in force', [], true],
  ])('%s', (_name, schedules, expected) => {
    expect(worksAtSite(schedules, 's1')).toBe(expected);
  });
});

describe('assertAssignableBoardResources site scope (AUT-1858)', () => {
  it('accepts a mechanic whose current schedule is at the site', async () => {
    await expect(assign(txWith([{ site_id: 's1' }]), 'm1')).resolves.toBeUndefined();
  });

  it('asks only for the version in force today (latest effective_from <= today)', async () => {
    const tx = txWith([{ site_id: 's1' }]);
    await assign(tx, 'm1');
    const select = tx.employee.findFirst.mock.calls[0][0].select.workSchedules;
    expect(select.take).toBe(1);
    expect(select.orderBy).toEqual({ effective_from: 'desc' });
    expect(select.where.effective_from.lte).toBeInstanceOf(Date);
  });

  it('rejects a mechanic of another site with 422 and a code', async () => {
    const error: unknown = await assign(txWith([{ site_id: 's2' }]), 'm1').catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject({
      code: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE',
    });
  });

  it('keeps unassigning (null) free of the site check', async () => {
    const tx = txWith(null);
    await assign(tx, null);
    expect(tx.employee.findFirst).not.toHaveBeenCalled();
  });
});
