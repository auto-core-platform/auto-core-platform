import { describe, expect, it, vi } from 'vitest';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import {
  TYRE_SET_SEARCH_LIMIT,
  TyreSetMechanicService,
} from './tyre-set-mechanic.service.js';

function row(id: string, status = 'IN_STORAGE') {
  return {
    id,
    number: 'TS-000042',
    season: 'WINTER',
    status,
    bin_label: 'M-13',
    location: { code: 'RACK-A' },
    vehicle: { plate: 'W-TEST-1' },
  };
}

function build(exact: unknown[] = [], partial: unknown[] = []) {
  const findSets = vi
    .fn<(args: any) => Promise<unknown[]>>()
    .mockResolvedValueOnce(exact)
    .mockResolvedValueOnce(partial);
  const findRacks = vi
    .fn<(args: any) => Promise<unknown[]>>()
    .mockResolvedValue([]);
  const service = new TyreSetMechanicService(
    {
      tyreSet: { findMany: findSets },
      storageLocation: { findMany: findRacks },
      tyreSetPreparation: {
        findMany: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
      },
    } as unknown as PrismaService,
    {
      getAuthenticatedUser: () => ({ role: 'TECH' }),
      getTenantId: async () => 'tenant-1',
    } as unknown as TenantContextService,
    { getSiteId: async () => 'site-1' } as unknown as SiteContextService,
  );
  return { service, findSets, findRacks };
}

describe('TyreSetMechanicService (AUT-4182)', () => {
  it('offers only active, non-system customer racks of the site', async () => {
    const { service, findRacks } = build();
    await service.racks();
    expect(findRacks.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      type: 'customer_storage',
      is_active: true,
      is_system: false,
      deletedAt: null,
    });
  });

  it.each(['ON_VEHICLE', 'RETURNED', 'DISPOSED', 'NEW'])(
    'shows no rack or bin for a %s set',
    async (status) => {
      const { service } = build([row('a', status)]);
      const res = await service.search('TS-42');
      expect(res.data[0]).toMatchObject({
        locationCode: null,
        binLabel: null,
      });
    },
  );

  it('matches rack and bin only on stored sets and never the VIN or customer', async () => {
    const { service, findSets } = build();
    await service.search('M-13');
    for (const [args] of findSets.mock.calls) {
      expect(args.where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
      for (const clause of args.where.OR) {
        if (clause.bin_label || clause.OR) {
          expect(clause.status).toBe('IN_STORAGE');
        }
      }
      expect(JSON.stringify(args.where)).not.toMatch(/vin|customer/);
    }
  });

  it('lists exact matches first and flags a cut-off list', async () => {
    const partial = Array.from({ length: TYRE_SET_SEARCH_LIMIT }, (_, i) =>
      row(`partial-${i}`),
    );
    const { service, findSets } = build([row('exact')], partial);
    const res = await service.search('M-13');
    expect(res.hasMore).toBe(true);
    expect(res.data).toHaveLength(TYRE_SET_SEARCH_LIMIT);
    expect(res.data[0].id).toBe('exact');
    expect(findSets.mock.calls[1][0]).toMatchObject({
      where: { id: { notIn: ['exact'] } },
      take: TYRE_SET_SEARCH_LIMIT,
    });
  });

  it('reports a complete list, and queries nothing for an empty term', async () => {
    const complete = build([row('exact')]);
    expect((await complete.service.search('M-13')).hasMore).toBe(false);
    const empty = build();
    expect(await empty.service.search('  ')).toEqual({
      data: [],
      hasMore: false,
    });
    expect(empty.findSets).not.toHaveBeenCalled();
  });
});
