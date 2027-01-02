import { describe, expect, it } from 'vitest';
import {
  buildWorkshopOrderFindAllWhere,
  buildWorkshopOrderListWhere,
} from './workshop-intake-query.helpers.js';
import { boardPickupWhere } from './workshop-board-pickup.helpers.js';
import { workshopOrderListFilterContext } from './workshop-order-list-cursor.js';
import { workshopDayWhere } from './workshop-order-day-filter.js';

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

  it('AUT-2849: readyForPickup applies the board rule beside search, tenant and site', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      search: 'Muster',
      readyForPickup: 'true',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      AND: [boardPickupWhere()],
    });
    expect(where.OR).toBeDefined();
    expect(
      buildWorkshopOrderListWhere(base.tenantId, base.siteId, {}).AND,
    ).toBeUndefined();
  });

  it('AUT-2849: the cursor chain resets when readyForPickup changes', () => {
    expect(
      workshopOrderListFilterContext({ readyForPickup: 'true' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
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

  it('filters the promised pickup to a half-open range within tenant and site, without handed over cars (AUT-2860)', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      pickupFrom: '2026-12-07T00:00:00.000Z',
      pickupBefore: '2026-12-08T00:00:00.000Z',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      vehicle_handed_over_at: null,
    });
    expect(where.pickup_promised_at).toEqual({
      gte: new Date('2026-12-07T00:00:00.000Z'),
      lt: new Date('2026-12-08T00:00:00.000Z'),
    });
  });

  it('leaves pickup and handover unfiltered without a pickup range', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {});
    expect(where.pickup_promised_at).toBeUndefined();
    expect(where.vehicle_handed_over_at).toBeUndefined();
  });

  it('explicit statuses win over the live default of customer lists (AUT-2504)', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      customerId: 'c1',
      statuses: 'COMPLETED,INVOICED',
    });
    expect(where.customer_id).toBe('c1');
    expect(where.status).toEqual({ in: ['COMPLETED', 'INVOICED'] });
  });

  it('defaults customer and vehicle lists to live statuses without statuses', () => {
    const where = buildWorkshopOrderListWhere(base.tenantId, base.siteId, {
      customerId: 'c1',
    });
    expect(where.status).toEqual({
      in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'],
    });
  });

  it('resets the cursor chain when a new filter changes', () => {
    expect(
      workshopOrderListFilterContext({ statuses: 'COMPLETED' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
    expect(
      workshopOrderListFilterContext({ scheduledFrom: '2026-12-07T00:00:00Z' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
    expect(
      workshopOrderListFilterContext({ pickupFrom: '2026-12-07T00:00:00Z' }),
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

  it('keeps waiting tasks and unanswered estimates inside the tenant scope (AUT-2034, AUT-4022)', () => {
    const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
      statuses: 'SCHEDULED,INTAKE,IN_PROGRESS',
      waitingTasks: 'true',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
      AND: [
        {
          OR: [
            {
              tasks: {
                some: {
                  tenant_id: 'tenant-1',
                  status: { in: ['WAITING_PARTS', 'WAITING_CUSTOMER'] },
                },
              },
            },
            {
              estimates: {
                some: { tenant_id: 'tenant-1', site_id: 'site-1' },
              },
            },
            // AUT-4621: the car is with the customer and no next visit is planned.
            {
              car_with_customer_since: { not: null },
              scheduled_start_at: null,
            },
          ],
        },
      ],
    });
  });

  it('adds earlier appointments and owed pickups to the day when asked, next to the search OR (AUT-4022)', () => {
    const window = {
      gte: new Date('2026-12-23T23:00:00.000Z'),
      lt: new Date('2026-12-24T23:00:00.000Z'),
    };
    const where = buildWorkshopOrderListWhere(
      't',
      's',
      { search: 'golf', includeDue: 'true' },
      window,
    );
    expect(where.OR).toBeDefined();
    expect(where.AND).toEqual([
      {
        OR: [
          workshopDayWhere(window),
          { scheduled_start_at: { lt: window.lt } },
          { pickup_promised_at: { lt: window.lt } },
        ],
      },
    ]);
    expect(buildWorkshopOrderListWhere('t', 's', {}, window).AND).toEqual([
      workshopDayWhere(window),
    ]);
    expect(workshopOrderListFilterContext({ includeDue: 'true' })).not.toEqual(
      workshopOrderListFilterContext({}),
    );
  });

  it('sets no task restriction without the waiting filter', () => {
    expect(buildWorkshopOrderListWhere('t', 's', {})).not.toHaveProperty(
      'tasks',
    );
  });

  it('resets the cursor chain when the waiting filter changes', () => {
    expect(
      workshopOrderListFilterContext({ waitingTasks: 'true' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
  });
});

describe('workshop order search: plate and part lines (AUT-2050)', () => {
  const clauses = (search: string) =>
    JSON.stringify(
      buildWorkshopOrderFindAllWhere('tenant-1', 'site-1', search),
    );

  it('finds a plate typed without the hyphen via plate_normalized', () => {
    expect(clauses('w7741ua')).toContain(
      '"plate_normalized":{"contains":"W7741UA"}',
    );
  });

  it.each(['BP-1014', 'bp1014', 'bp 1014'])(
    'matches the part number "%s" without separators',
    (search) => {
      expect(clauses(search)).toContain(
        '"item_no_search":{"contains":"' +
          search.replace(/[^A-Za-z0-9]/g, '') +
          '"',
      );
    },
  );

  it('matches the part description and only open part lines', () => {
    const json = clauses('Brake');
    expect(json).toContain('"description":{"contains":"Brake"');
    expect(json).toContain('"type":"PART"');
    expect(json).toContain('"in":["REQUESTED","PENDING_PICK"]');
    expect(json).not.toContain('CONSUMED');
  });

  it('matches the key tag of the order (AUT-4041)', () => {
    expect(clauses('Haken')).toContain('"key_tag":{"contains":"Haken"');
  });

  it('keeps the tenant and site scope and adds no clause without a search', () => {
    expect(buildWorkshopOrderFindAllWhere('tenant-1', 'site-1', '  ')).toEqual({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
    });
    expect(clauses('Brake')).toContain('"tenant_id":"tenant-1"');
  });
});

describe('buildWorkshopOrderListWhere plate search (AUT-2032)', () => {
  const plateCondition = (plate: string) =>
    JSON.stringify({ plate_normalized: { contains: plate } });

  it.each(['W3301UA', 'w 3301 ua', 'W-3301-UA'])(
    'keeps scope and finds the normalized plate for "%s" (offset, cursor and count share this where)',
    (search) => {
      const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
        search,
      });
      expect(where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
      expect(JSON.stringify(where.OR)).toContain(plateCondition('W3301UA'));
    },
  );

  it('keeps the plate condition next to the customer and status restriction', () => {
    const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
      search: 'w 3301 ua',
      customerId: 'c-1',
      statuses: 'COMPLETED',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      customer_id: 'c-1',
      status: { in: expect.any(Array) },
    });
    expect(JSON.stringify(where.OR)).toContain(plateCondition('W3301UA'));
  });
});

describe('exact order number in any status (AUT-4021)', () => {
  const narrowed = {
    search: ' WO-2026-0065 ',
    statuses: 'SCHEDULED,INTAKE,IN_PROGRESS',
    waitingTasks: 'true',
  };

  it('keeps the filtered matches and adds the exact number inside tenant, site and customer scope', () => {
    const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
      ...narrowed,
      customerId: 'c1',
      matchExactNumber: 'true',
    });
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      customer_id: 'c1',
    });
    expect(where.OR).toEqual([
      expect.objectContaining({
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
      }),
      { order_number: { in: ['WO-2026-0065'], mode: 'insensitive' } },
    ]);
    expect(where).not.toHaveProperty('status');
    expect(where).not.toHaveProperty('tasks');
  });

  it.each([{}, { matchExactNumber: 'true', search: '  ' }])(
    'keeps the status restriction without the opt-in or without a search (%j)',
    (extra) => {
      const where = buildWorkshopOrderListWhere('tenant-1', 'site-1', {
        ...narrowed,
        matchExactNumber: undefined,
        ...extra,
      });
      expect(where.status).toEqual({
        in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'],
      });
    },
  );

  it('resets the cursor chain when the exact match is switched on', () => {
    expect(
      workshopOrderListFilterContext({ matchExactNumber: 'true' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
  });
});

describe('workshop day filter (AUT-2872)', () => {
  const window = {
    gte: new Date('2026-12-19T23:00:00.000Z'),
    lt: new Date('2026-12-20T23:00:00.000Z'),
  };

  it('keeps tenant and site and adds appointments or walk-ins of the day beside the search', () => {
    const where = buildWorkshopOrderListWhere(
      'tenant-1',
      'site-1',
      { search: 'Muster', readyForPickup: 'true' },
      window,
    );
    expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
    expect(where.OR).toBeDefined();
    expect(where.AND).toEqual([workshopDayWhere(window), boardPickupWhere()]);
    expect(workshopDayWhere(window).OR).toEqual([
      { scheduled_start_at: window },
      {
        scheduled_start_at: null,
        status: { not: 'SCHEDULED' },
        createdAt: window,
      },
    ]);
  });

  it('resets the cursor chain when the day changes', () => {
    expect(
      workshopOrderListFilterContext({ workshopDay: '2026-12-20' }),
    ).not.toEqual(
      workshopOrderListFilterContext({ workshopDay: '2026-12-21' }),
    );
  });
});
