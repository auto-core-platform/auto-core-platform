import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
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

async function assign(
  tx: ReturnType<typeof txWith>,
  mechanicId: string | null,
) {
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
    await expect(
      assign(txWith([{ site_id: 's1' }]), 'm1'),
    ).resolves.toBeUndefined();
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
    const error: unknown = await assign(
      txWith([{ site_id: 's2' }]),
      'm1',
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      {
        code: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE',
      },
    );
  });

  it('keeps unassigning (null) free of the site check', async () => {
    const tx = txWith(null);
    await assign(tx, null);
    expect(tx.employee.findFirst).not.toHaveBeenCalled();
  });
});

describe('assertAssignableBoardResources rejection codes (AUT-1871)', () => {
  function employeeTx(employee: { role: string; is_active: boolean } | null) {
    const tx = txWith([]);
    tx.employee.findFirst.mockResolvedValue(
      employee && { id: 'm1', workSchedules: [], ...employee },
    );
    return tx;
  }

  it.each([
    [
      'unknown mechanic',
      null,
      NotFoundException,
      'WORKSHOP_BOARD_MECHANIC_NOT_FOUND',
    ],
    [
      'inactive mechanic',
      { role: 'MECHANIC', is_active: false },
      NotFoundException,
      'WORKSHOP_BOARD_MECHANIC_INACTIVE',
    ],
    [
      'employee without the mechanic role',
      { role: 'RECEPTIONIST', is_active: true },
      UnprocessableEntityException,
      'WORKSHOP_BOARD_MECHANIC_WRONG_ROLE',
    ],
  ])('%s carries its own code', async (_name, employee, type, code) => {
    const error: unknown = await assign(employeeTx(employee), 'm1').catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(type);
    expect(
      (error as NotFoundException | UnprocessableEntityException).getResponse(),
    ).toMatchObject({ code });
  });

  it.each([
    ['unknown bay', null, 'WORKSHOP_BOARD_BAY_NOT_FOUND'],
    [
      'inactive bay',
      { id: 'b1', is_active: false },
      'WORKSHOP_BOARD_BAY_INACTIVE',
    ],
  ])('%s carries its own code', async (_name, bay, code) => {
    const tx = txWith([]);
    tx.bay.findFirst.mockResolvedValue(bay);
    const error: unknown = await assertAssignableBoardResources({
      tx: tx as never,
      tenantId: 't1',
      siteId: 's1',
      bayId: 'b1',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toMatchObject({ code });
  });
});

describe('assertAssignableBoardResources plannable setting (AUT-3066)', () => {
  function employeeTx(role: string, plannable: boolean) {
    const tx = txWith([]);
    tx.employee.findFirst.mockResolvedValue({
      id: 'm1',
      role,
      plannable,
      is_active: true,
      workSchedules: [],
    });
    return tx;
  }

  it('accepts an apprentice switched to plannable', async () => {
    await expect(
      assign(employeeTx('APPRENTICE', true), 'm1'),
    ).resolves.toBeUndefined();
  });

  it('rejects a mechanic switched off with 422', async () => {
    await expect(
      assign(employeeTx('MECHANIC', false), 'm1'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
