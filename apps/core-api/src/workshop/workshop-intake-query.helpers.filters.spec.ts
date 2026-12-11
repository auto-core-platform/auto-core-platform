import {
  buildWorkshopOrderFindAllWhere,
  buildWorkshopOrderListWhere,
} from './workshop-intake-query.helpers.js';
import { workshopOrderListFilterContext } from './workshop-order-list-cursor.js';

describe('buildWorkshopOrderListWhere status and schedule filters', () => {
  const base = { tenantId: 'tenant-1', siteId: 'site-1' };

  it('always keeps the tenant and the active site scope', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      statuses: 'COMPLETED',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      status: { in: ['COMPLETED'] },
    });
  });

  it('filters several statuses and ignores unknown ones', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      statuses: 'SCHEDULED,BOGUS,IN_PROGRESS',
    });
    expect(where.status).toEqual({ in: ['SCHEDULED', 'IN_PROGRESS'] });
  });

  it('sets no status filter without statuses', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {});
    expect(where.status).toBeUndefined();
    expect(where.scheduled_start_at).toBeUndefined();
  });

  it('filters the scheduled start to a half-open range', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      scheduledFrom: '2026-12-07T00:00:00.000Z',
      scheduledBefore: '2026-12-08T00:00:00.000Z',
    });
    expect(where.scheduled_start_at).toEqual({
      gte: new Date('2026-12-07T00:00:00.000Z'),
      lt: new Date('2026-12-08T00:00:00.000Z'),
    });
  });

  it('keeps the live restriction of customer lists when statuses are given', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      customerId: 'c1',
      statuses: 'COMPLETED,IN_PROGRESS',
    });
    expect(where.status).toEqual({ in: ['IN_PROGRESS'] });
  });

  it('resets the cursor chain when a new filter changes', () => {
    expect(
      workshopOrderListFilterContext({ statuses: 'COMPLETED' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
    expect(
      workshopOrderListFilterContext({ scheduledFrom: '2026-12-07T00:00:00Z' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
  });
});

describe('buildWorkshopOrderListWhere search (AUT-2031)', () => {
  const filterSets = [
    {},
    { statuses: 'COMPLETED' },
    { customerId: 'c1' },
    { customerId: 'c1', statuses: 'IN_PROGRESS' },
  ];

  it.each(['Huber Johanna', '+43 660 1234567', 'a@b.at'])(
    'keeps the customer search of "%s" with and without other filters',
    (search) => {
      const expected = buildWorkshopOrderFindAllWhere(
        'tenant-1',
        'site-1',
        search,
      ).OR;
      expect(expected).toBeDefined();
      for (const filters of filterSets) {
        const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
          search,
          ...filters,
        });
        expect(where.OR).toEqual(expected);
        expect(where).toMatchObject({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
        });
      }
    },
  );
});

describe('KVA state filter (AUT-1927)', () => {
  it('filters on the newest estimate version inside the tenant and site scope', () => {
    const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
      estimateStates: 'PENDING',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      estimates: {
        some: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          versions: { some: { tenant_id: 'tenant-1', is_latest: true } },
        },
      },
    });
  });

  it('applies no estimate restriction when the filter is off', () => {
    expect(buildWorkshopOrderListWhere('t', 's', {})).not.toHaveProperty(
      'estimates',
    );
  });

  it('resets the cursor chain when the KVA states change', () => {
    expect(
      workshopOrderListFilterContext({ estimateStates: 'PENDING' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
  });
});
