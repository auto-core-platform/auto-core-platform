import { describe, expect, it, vi } from 'vitest';
import { WorkshopBookingRequestStatus } from '@prisma/client';
import { parseSearchQuery } from '../search-query.parser.js';
import type { SearchContext } from '../search.types.js';
import { BookingRequestSearchProvider } from './booking-request-search.provider.js';

const ROW = {
  id: 'br1',
  site_id: 'site-a',
  customer_name: 'Anna Alpin',
  plate: 'IL-4WD1',
  scheduled_start_at: new Date('2026-12-10T09:00:00.000Z'),
};

function setup(rows: unknown[] = [ROW]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const provider = new BookingRequestSearchProvider({
    workshopBookingRequest: { findMany },
  } as never);
  const ctx = (q: string): SearchContext => ({
    tenantId: 'tenant-a',
    role: 'SALES',
    authUser: null,
    query: parseSearchQuery(q),
    limit: 5,
    lang: 'de',
    getSiteScope: () =>
      Promise.resolve({ activeSiteId: 'site-a', siteIds: ['site-a'] }),
  });
  return { provider, findMany, ctx };
}

describe('BookingRequestSearchProvider', () => {
  it('is limited to back-office roles like online_booking.request.read', () => {
    expect(setup().provider.allowedRoles).toEqual(['OWNER', 'ADMIN', 'SALES']);
  });

  it('finds an open request by plate and links the filtered page', async () => {
    const { provider, findMany, ctx } = setup();
    const hits = await provider.search(ctx('IL-4WD1'));
    expect(hits).toEqual([
      expect.objectContaining({
        type: 'booking_request',
        id: 'br1',
        title: 'Anna Alpin',
        href: '/workshop/booking-requests?q=IL-4WD1',
        siteId: 'site-a',
        subtitle: expect.stringContaining('10.12.2026, 10:00'),
      }),
    ]);
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenant_id: 'tenant-a',
      site_id: { in: ['site-a'] },
      status: WorkshopBookingRequestStatus.HELD,
      tenant: { online_booking_enabled: true },
    });
    expect(where.hold_expires_at.gt).toBeInstanceOf(Date);
    expect(JSON.stringify(where.AND)).toContain('plate_normalized');
    expect(JSON.stringify(where.AND)).toContain('IL4WD1');
  });

  it('matches name, normalized email and phone', async () => {
    const { provider, findMany, ctx } = setup();
    await provider.search(ctx('Anna Alpin'));
    expect(JSON.stringify(findMany.mock.calls[0][0].where.AND)).toContain(
      'customer_name',
    );
    findMany.mockClear();
    await provider.search(ctx('anna@alpin.at'));
    expect(JSON.stringify(findMany.mock.calls[0][0].where.AND)).toContain(
      'email_normalized',
    );
    findMany.mockClear();
    await provider.search(ctx('+43 664 1234567'));
    const phoneWhere = JSON.stringify(findMany.mock.calls[0][0].where.AND);
    expect(phoneWhere).toContain('"phone"');
    expect(phoneWhere).toContain('+436641234567');
  });

  it('queries nothing for input that names no request field', async () => {
    const { provider, findMany, ctx } = setup();
    expect(await provider.search(ctx('4711'))).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('searches the active site only, not the other sites of the caller', async () => {
    const { provider, findMany, ctx } = setup();
    await provider.search({
      ...ctx('IL-4WD1'),
      getSiteScope: () =>
        Promise.resolve({
          activeSiteId: 'site-a',
          siteIds: ['site-a', 'site-b'],
        }),
    });
    expect(findMany.mock.calls.length).toBeGreaterThan(0);
    for (const [args] of findMany.mock.calls) {
      expect(args.where.site_id).toEqual({ in: ['site-a'] });
    }
  });

  it('never searches a site outside the caller scope', async () => {
    const { provider, findMany, ctx } = setup([]);
    const scoped = {
      ...ctx('IL-4WD1'),
      getSiteScope: () => Promise.resolve({ activeSiteId: null, siteIds: [] }),
    };
    expect(await provider.search(scoped)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
