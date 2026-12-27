import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import { REVENUE_GROUPS_REQUIRING_MAPPING } from '../finance/revenue-group.mapper.js';
import { loadTenantSetupStatus } from './tenant-setup-status.js';
import {
  AT_SELLER,
  COMPLETE_ROWS,
  fakeSetupPrisma,
  mappedProfile,
  type SetupRows,
} from './tenant-setup-status.spec.support.js';

function statusOf(rows: SetupRows) {
  const prisma = fakeSetupPrisma({ t1: rows });
  return loadTenantSetupStatus(prisma as unknown as PrismaService, 't1');
}

describe('loadTenantSetupStatus (AUT-3229)', () => {
  it('reports 7/7 once every step is really usable', async () => {
    await expect(statusOf(COMPLETE_ROWS)).resolves.toMatchObject({
      doneCount: 7,
      totalCount: 7,
      nextStep: null,
      unmappedTaxRates: [],
    });
  });

  it('reports 0/7 for an empty tenant', async () => {
    await expect(statusOf({})).resolves.toMatchObject({
      doneCount: 0,
      totalCount: 7,
      nextStep: 'company',
    });
  });

  it('keeps the company open while the seller could not issue an invoice', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      legalEntities: [{ ...AT_SELLER, vat_id: null }],
    });
    expect(status.steps.company).toBe(false);
    expect(status.incompleteLegalEntityIds).toEqual(['le-1']);
  });

  it('keeps accounting open until every tax rate of the country has an account', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      profiles: [mappedProfile([20])],
    });
    expect(status.steps.accounting).toBe(false);
    expect(status.unmappedTaxRates).toEqual(['13.00', '10.00', '0.00']);
    expect(status.unmappedLegalEntityIds).toEqual(['le-1']);
  });

  it('expects the German rates from a German seller', async () => {
    const seller = { ...AT_SELLER, country_iso: 'DE' };
    const done = await statusOf({
      ...COMPLETE_ROWS,
      legalEntities: [seller],
      profiles: [mappedProfile([19, 7, 0])],
    });
    expect(done.steps.accounting).toBe(true);
    const open = await statusOf({ ...COMPLETE_ROWS, legalEntities: [seller] });
    expect(open.unmappedTaxRates).toEqual(['19.00', '7.00']);
  });

  it('keeps accounting open for a second company without a mapping', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      legalEntities: [AT_SELLER, { ...AT_SELLER, id: 'le-2' }],
    });
    expect(status.steps.accounting).toBe(false);
    expect(status.unmappedLegalEntityIds).toEqual(['le-2']);
  });

  it('asks for a mapping of each active revenue group', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      revenueGroups: [
        { id: 7, name: 'Teile', tax_rate: '20', account_number: '4000' },
      ],
    });
    expect(status.steps.accounting).toBe(false);
  });

  it('asks for a mapping of a deactivated group that articles still use', async () => {
    const prisma = fakeSetupPrisma({
      t1: {
        ...COMPLETE_ROWS,
        revenueGroups: [
          {
            id: 8,
            name: 'Altreifen',
            tax_rate: '20',
            account_number: '4090',
            is_active: false,
          },
        ],
      },
    });
    const status = await loadTenantSetupStatus(
      prisma as unknown as PrismaService,
      't1',
    );
    expect(status.steps.accounting).toBe(false);
    expect(prisma.revenueGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', ...REVENUE_GROUPS_REQUIRING_MAPPING },
      }),
    );
  });

  it('needs a member on every active site', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      sites: [
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
        { id: 'closed', is_active: false },
      ],
    });
    expect(status.steps).toMatchObject({ site: true, team: false });
    expect(status.sitesWithoutMembers).toBe(1);
  });

  it('counts a sales order as the first order', async () => {
    const status = await statusOf({
      ...COMPLETE_ROWS,
      workshopOrder: false,
      salesOrder: true,
    });
    expect(status.steps.firstOrder).toBe(true);
  });

  it('limits every query to the asked tenant', async () => {
    const prisma = fakeSetupPrisma({ t1: {}, t2: COMPLETE_ROWS });
    const status = await loadTenantSetupStatus(
      prisma as unknown as PrismaService,
      't1',
    );
    expect(status.doneCount).toBe(0);
    for (const model of Object.values(prisma)) {
      for (const query of Object.values(model)) {
        for (const [args] of query.mock.calls) {
          expect(args.where.tenant_id).toBe('t1');
        }
      }
    }
  });
});
