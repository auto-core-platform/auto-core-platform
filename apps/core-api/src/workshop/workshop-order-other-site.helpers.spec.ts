import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import { workshopOrderNotFound } from './workshop-order-other-site.helpers.js';

const scope = { tenantId: 'tenant-1', siteId: 'site-graz', id: 'wo-1' };

function setup(found: { site: { id: string; name: string } } | null) {
  const findFirst = jest
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue(found);
  const prisma = { workshopOrder: { findFirst } } as unknown as PrismaService;
  return { prisma, findFirst };
}

describe('workshopOrderNotFound', () => {
  it('names the site of an order at another authorized site, searching only tenant and authorized sites', async () => {
    const { prisma, findFirst } = setup({
      site: { id: 'site-wien', name: 'Wien' },
    });

    const error = await workshopOrderNotFound(prisma, scope, () =>
      Promise.resolve(['site-graz', 'site-wien']),
    );

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toMatchObject({
      code: 'WORKSHOP_ORDER_AT_OTHER_SITE',
      siteId: 'site-wien',
      siteName: 'Wien',
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: 'tenant-1',
        site_id: { in: ['site-wien'] },
      },
      select: { site: { select: { id: true, name: true } } },
    });
  });

  it('stays a plain 404 when no authorized site has the order', async () => {
    const { prisma } = setup(null);

    const error = await workshopOrderNotFound(prisma, scope, () =>
      Promise.resolve(['site-graz', 'site-wien']),
    );

    expect(error.getResponse()).not.toHaveProperty('code');
  });

  it('does not look elsewhere without another authorized site', async () => {
    const { prisma, findFirst } = setup(null);

    const error = await workshopOrderNotFound(prisma, scope, () =>
      Promise.resolve(['site-graz']),
    );

    expect(error.getResponse()).not.toHaveProperty('code');
    expect(findFirst).not.toHaveBeenCalled();
  });
});
