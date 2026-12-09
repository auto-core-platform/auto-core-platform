import { UnprocessableEntityException } from '@nestjs/common';
import {
  assertAssignableBoardResources,
  mechanicSiteScope,
} from './workshop-board-assign.helpers.js';

function txWith(mechanic: object | null, atSiteCount: number) {
  return {
    employee: {
      findFirst: jest.fn().mockResolvedValue(mechanic),
      count: jest.fn().mockResolvedValue(atSiteCount),
    },
    bay: { findFirst: jest.fn() },
  };
}

const mechanicRow = { id: 'm1', role: 'MECHANIC', is_active: true };

describe('assertAssignableBoardResources site scope (AUT-1858)', () => {
  it('accepts a mechanic who works at the site', async () => {
    const tx = txWith(mechanicRow, 1);
    await expect(
      assertAssignableBoardResources({
        tx: tx as never,
        tenantId: 't1',
        siteId: 's1',
        mechanicId: 'm1',
      }),
    ).resolves.toBeUndefined();
    expect(tx.employee.count.mock.calls[0][0].where).toEqual({
      id: 'm1',
      tenant_id: 't1',
      ...mechanicSiteScope('s1'),
    });
  });

  it('rejects a mechanic of another site with 422 and a code', async () => {
    const tx = txWith(mechanicRow, 0);
    const error: unknown = await assertAssignableBoardResources({
      tx: tx as never,
      tenantId: 't1',
      siteId: 's1',
      mechanicId: 'm1',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject({
      code: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE',
    });
  });

  it('keeps unassigning (null) free of the site check', async () => {
    const tx = txWith(null, 0);
    await assertAssignableBoardResources({
      tx: tx as never,
      tenantId: 't1',
      siteId: 's1',
      mechanicId: null,
    });
    expect(tx.employee.count).not.toHaveBeenCalled();
  });
});
