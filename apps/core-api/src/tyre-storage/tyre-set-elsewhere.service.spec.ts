import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { TyreSetElsewhereService } from './tyre-set-elsewhere.service.js';

function build({ role = 'SALES', siteIds = ['graz', 'wien'] } = {}) {
  const findMany = jest
    .fn<(args: unknown) => Promise<unknown[]>>()
    .mockResolvedValue([
      {
        id: 'set-1',
        label: 'Winterreifen Octavia',
        status: 'IN_STORAGE',
        bin_label: '02',
        site: { name: 'Wien' },
        location: { code: 'RL-A' },
      },
    ]);
  const count = jest.fn(() => Promise.resolve(1));
  const service = new TyreSetElsewhereService(
    {
      tyreSet: { findMany, count },
      $transaction: (calls: Promise<unknown>[]) => Promise.all(calls),
    } as never,
    {
      getAuthenticatedUser: () => ({ role }),
      getTenantId: () => Promise.resolve('tenant-1'),
    } as never,
    {
      getSite: () => Promise.resolve({ id: 'graz', name: 'Graz' }),
      listAuthorizedSiteIds: () => Promise.resolve(siteIds),
    } as never,
  );
  return { service, findMany };
}

describe('TyreSetElsewhereService (AUT-4189)', () => {
  it('searches only the other authorized sites of the tenant', async () => {
    const { service, findMany } = build();

    await expect(service.find({ search: 'Gruber' })).resolves.toEqual({
      activeSiteName: 'Graz',
      total: 1,
      data: [
        {
          id: 'set-1',
          label: 'Winterreifen Octavia',
          siteName: 'Wien',
          status: 'IN_STORAGE',
          locationCode: 'RL-A',
          binLabel: '02',
        },
      ],
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['wien'] },
        }),
      }),
    );
  });

  it.each([
    ['no term and no id', {}, ['graz', 'wien']],
    ['a blank term', { search: '  ' }, ['graz', 'wien']],
    ['no other site', { search: 'Gruber' }, ['graz']],
  ])('returns nothing for %s', async (_case, query, siteIds) => {
    const { service, findMany } = build({ siteIds });

    await expect(service.find(query)).resolves.toMatchObject({ total: 0 });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('refuses a role without tyre storage access', async () => {
    const { service } = build({ role: 'ACCOUNTANT' });

    await expect(service.find({ search: 'Gruber' })).rejects.toThrow(
      ForbiddenException,
    );
  });
});
