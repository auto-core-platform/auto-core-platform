import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildPickListOrderBy,
  buildPickListWhere,
  executePickList,
} from './workshop-pick-list.helpers.js';

function makePrisma(rows: unknown[] = [], count = rows.length) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const countFn = vi.fn().mockResolvedValue(count);
  return {
    findMany,
    count: countFn,
    prisma: asFake<PrismaService>({
      workshopOrder: asFake<PrismaService['workshopOrder']>({
        findMany,
        count: countFn,
      }),
      workshopEstimate: asFake<PrismaService['workshopEstimate']>({
        findMany: vi.fn().mockResolvedValue([]),
      }),
      site: asFake<PrismaService['site']>({
        findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      }),
      workshopOpeningHour: asFake<PrismaService['workshopOpeningHour']>({
        findMany: vi.fn().mockResolvedValue([]),
      }),
      workshopHoliday: asFake<PrismaService['workshopHoliday']>({
        findMany: vi.fn().mockResolvedValue([]),
      }),
    }),
  };
}

describe('workshop pick list (AUT-2051)', () => {
  const window = {
    todayStart: new Date('2026-03-09T23:00:00Z'),
    tomorrowStart: new Date('2026-03-10T23:00:00Z'),
    end: new Date('2026-03-11T23:00:00Z'),
  };

  it('scopes to tenant and site, pickable or return rows and an open catalog PART line', () => {
    const where = buildPickListWhere('tenant-1', 'site-1', window);
    expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
    const json = JSON.stringify(where.AND);
    expect(json).toContain(
      `"in":["${WorkshopOrderStatus.INTAKE}","${WorkshopOrderStatus.IN_PROGRESS}"]`,
    );
    expect(json).toContain('"catalog_item_id":{"not":null}');
    expect(json).toContain('"notIn":["STAGED","CONSUMED","CANCELLED"]');
    expect(json).toContain(
      '"status":"CANCELLED","staging_location_id":{"not":null}',
    );
  });

  it('keeps orders whose only open line is a free-text part, tenant scoped and without excluded lines (AUT-4089)', () => {
    const json = JSON.stringify(
      buildPickListWhere('tenant-1', 'site-1', window).AND,
    );
    expect(json).toContain(
      '"tenant_id":"tenant-1","OR":[{"type":"PART","catalog_item_id":{"not":null}',
    );
    expect(json).toContain(
      '{"type":"PART","catalog_item_id":null,"pick_excluded":false,"standard_fee_id":null',
    );
  });

  it('drops the return rows from the tomorrow filter and keeps only planned orders', () => {
    const json = JSON.stringify(
      buildPickListWhere('tenant-1', 'site-1', window, { when: 'tomorrow' })
        .AND,
    );
    expect(json).not.toContain('"CANCELLED","staging_location_id"');
    expect(json).not.toContain('"INTAKE"');
    expect(json).toContain(window.tomorrowStart.toISOString());
  });

  it.each([
    ['partial', true],
    ['open', false],
  ])('narrows to the %s pick state (AUT-2043)', (pickState, hasStaged) => {
    const where = buildPickListWhere('tenant-1', 'site-1', window, {
      pickState,
    });
    const [queueRows, facet] = (where.AND as unknown[]).map((part) =>
      JSON.stringify(part),
    );
    expect(facet).toContain('"in":["STAGED","CONSUMED"]');
    expect(facet.includes('"NOT"')).toBe(!hasStaged);
    // The open-line rule of the queue stays in place.
    expect(queueRows).toContain('"notIn":["STAGED","CONSUMED","CANCELLED"]');
  });

  it.each(['partial', 'open'])(
    'counts a partly staged line, tenant-scoped, for the %s pick state (AUT-4093)',
    (pickState) => {
      const where = buildPickListWhere('tenant-1', 'site-1', window, {
        pickState,
      });
      const facet = JSON.stringify((where.AND as unknown[])[1]);
      expect(facet).toContain(
        '"parts_reservations":{"some":{"tenant_id":"tenant-1","status":{"not":"CANCELLED"}',
      );
      expect(facet).toContain('"quantity_staged":{"gt":0}');
    },
  );

  it.each([
    ['asc', 'begun'],
    ['desc', 'untouched'],
  ] as const)(
    'ranks a begun order as further along than an untouched one, %s (AUT-4093)',
    async (sortDirection, first) => {
      const created = new Date('2026-01-01T00:00:00Z');
      const row = (id: string) => ({
        id,
        createdAt: created,
        tasks: [{ line_items: [{ id: `${id}-line` }] }],
      });
      const { prisma, findMany } = makePrisma();
      findMany
        .mockResolvedValueOnce([{ id: 'begun' }])
        .mockResolvedValueOnce([row('untouched'), row('begun')])
        .mockResolvedValueOnce([]);
      await executePickList(prisma, 'tenant-1', 'site-1', {
        sortField: 'pickProgress',
        sortDirection,
        pageSize: 1,
      });
      expect(findMany.mock.calls[2][0].where).toMatchObject({
        id: { in: [first] },
      });
    },
  );

  it.each([undefined, '', 'open,partial'])(
    'keeps every order for the pick state %o',
    (pickState) => {
      expect(
        buildPickListWhere('tenant-1', 'site-1', window, { pickState }).AND,
      ).toHaveLength(1);
    },
  );

  it('answers one page with a single list query and a count', async () => {
    const { prisma, findMany, count } = makePrisma(
      [{ id: 'o-1', tasks: [], customer: null, vehicle: null }],
      205,
    );
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {
      page: 2,
      pageSize: 10,
      sortField: 'orderNo',
      sortDirection: 'asc',
    });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 10, take: 10 });
    expect(result.meta).toEqual({
      total: 205,
      page: 2,
      pageSize: 10,
      pageCount: 21,
    });
  });

  it.each(['orderNo', 'pickProgress'])(
    'loads the tenant-scoped live reservations with the page sorted by %s (AUT-4076)',
    async (sortField) => {
      const { prisma, findMany } = makePrisma([], 0);
      await executePickList(prisma, 'tenant-1', 'site-1', { sortField });
      const where = { tenant_id: 'tenant-1', status: { not: 'CANCELLED' } };
      expect(findMany.mock.calls.at(-1)?.[0]).toMatchObject({
        select: {
          tasks: {
            select: {
              line_items: { select: { parts_reservations: { where } } },
            },
          },
        },
      });
    },
  );

  it('returns an empty page when nothing is open to pick', async () => {
    const { prisma } = makePrisma([], 0);
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {});
    expect(result.data).toEqual([]);
    expect(result.meta.total).toBe(0);
  });

  it('ranks by open line count before paging when sorting by pickProgress', async () => {
    const created = new Date('2026-01-01T00:00:00Z');
    const ranking = [
      {
        id: 'small',
        createdAt: created,
        tasks: [{ line_items: [{ id: 'a' }] }],
      },
      {
        id: 'big',
        createdAt: created,
        tasks: [{ line_items: [{ id: 'b' }, { id: 'c' }] }],
      },
    ];
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(ranking)
      .mockResolvedValueOnce([
        { id: 'small', tasks: [], customer: null, vehicle: null },
        { id: 'big', tasks: [], customer: null, vehicle: null },
      ]);
    const base = makePrisma();
    const prisma = asFake<PrismaService>({
      ...base.prisma,
      workshopOrder: asFake<PrismaService['workshopOrder']>({
        findMany,
        count: vi.fn(),
      }),
    });
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {
      sortField: 'pickProgress',
      sortDirection: 'desc',
      pageSize: 1,
    });
    expect(result.data.map((order) => order.id)).toEqual(['big']);
    expect(result.meta.total).toBe(2);
    expect(findMany.mock.calls[2][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      id: { in: ['big'] },
    });
  });

  it('orders the base list by earliest start, no start last, then age (AUT-4087)', () => {
    expect(buildPickListOrderBy(undefined)).toEqual([
      { scheduled_start_at: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(buildPickListOrderBy('unknown')).toEqual(
      buildPickListOrderBy(undefined),
    );
  });

  it.each([
    ['mechanic', { mechanic: { name: 'desc' } }],
    ['plate', { vehicle: { plate: 'desc' } }],
    ['openedAt', { createdAt: 'desc' }],
  ])('sorts by %s in the database', (field, expected) => {
    expect(buildPickListOrderBy(field, 'desc')[0]).toEqual(expected);
  });

  const ranked = [
    { id: 'early', priority: null },
    { id: 'normal', priority: 'NORMAL' },
    { id: 'high', priority: 'HIGH' },
    { id: 'urgent-late', priority: 'URGENT' },
    { id: 'urgent-no-start', priority: 'URGENT' },
  ];

  it.each([undefined, 'neededFrom', 'unknown'])(
    'puts urgent orders first across pages for the sort %o (AUT-4087)',
    async (sortField) => {
      const { prisma, findMany } = makePrisma(ranked);
      findMany.mockResolvedValueOnce(ranked).mockResolvedValueOnce(
        ['urgent-late', 'urgent-no-start', 'early'].map((id) => ({
          id,
          tasks: [],
          customer: null,
          vehicle: null,
        })),
      );
      const result = await executePickList(prisma, 'tenant-1', 'site-1', {
        sortField,
        pageSize: 3,
      });
      expect(findMany.mock.calls[0][0]).toMatchObject({
        where: { tenant_id: 'tenant-1', site_id: 'site-1' },
        select: { id: true, priority: true },
        orderBy: buildPickListOrderBy(sortField),
      });
      expect(findMany.mock.calls[1][0].where).toEqual({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        id: { in: ['urgent-late', 'urgent-no-start', 'early'] },
      });
      expect(result.meta).toMatchObject({ total: 5, pageCount: 2 });
    },
  );

  it.each([
    ['URGENT', { priority: { in: ['URGENT'] } }],
    ['URGENT,HIGH', { priority: { in: ['HIGH', 'URGENT'] } }],
    ['NORMAL', { OR: [{ priority: { in: ['NORMAL'] } }, { priority: null }] }],
  ])('filters by priority %s (AUT-4087)', (priority, expected) => {
    const where = buildPickListWhere('tenant-1', 'site-1', window, {
      priority,
    });
    expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
    expect(where.AND).toContainEqual(expected);
  });

  it.each([undefined, '', 'NORMAL,HIGH,URGENT'])(
    'keeps every order for the priority %o (AUT-4087)',
    (priority) => {
      expect(
        buildPickListWhere('tenant-1', 'site-1', window, { priority }).AND,
      ).toHaveLength(1);
    },
  );

  it('returns the mechanic name instead of the relation', async () => {
    const { prisma } = makePrisma([
      {
        id: 'o-1',
        tasks: [],
        customer: null,
        vehicle: null,
        mechanic: { name: 'Lukas Hofer' },
      },
    ]);
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {});
    expect(result.data[0]).toMatchObject({
      id: 'o-1',
      mechanic_name: 'Lukas Hofer',
    });
    expect(result.data[0]).not.toHaveProperty('mechanic');
  });

  it('hides declined orders in every view and lists them only with picked parts (AUT-3875)', () => {
    const approvals = new Map([['declined-1', 'DECLINED'] as const]);
    for (const when of ['all', 'today'] as const) {
      const json = JSON.stringify(
        buildPickListWhere('tenant-1', 'site-1', window, { when }, approvals)
          .AND,
      );
      expect(json).toContain('"notIn":["declined-1"]');
      expect(json).toContain('"in":["declined-1"]');
      expect(json).toContain('"quantity_staged":{"gt":0}');
    }
  });

  it('asks back any staged part of a declined order, picked or received (AUT-3875)', () => {
    const where = buildPickListWhere(
      'tenant-1',
      'site-1',
      window,
      {},
      new Map([['declined-1', 'DECLINED'] as const]),
    );
    const [queueRows] = where.AND as Array<{ OR: unknown[] }>;
    const declinedRows = JSON.stringify(queueRows.OR.at(-1));
    expect(declinedRows).toContain('"quantity_staged":{"gt":0}');
    expect(declinedRows).not.toContain('"kind"');
  });

  it.each([
    ['all', undefined, false],
    ['today', undefined, true],
    ['tomorrow', undefined, true],
    ['today', 'waiting', false],
  ] as const)(
    'view %s with filter %s leaves waiting orders out: %s (AUT-3875)',
    (when, approval, excluded) => {
      const json = JSON.stringify(
        buildPickListWhere(
          'tenant-1',
          'site-1',
          window,
          { when, approval },
          new Map([['waiting-1', 'WAITING'] as const]),
        ).AND,
      );
      expect(json.includes('"notIn":["waiting-1"]')).toBe(excluded);
    },
  );

  it('keeps only waiting orders for the approval filter, also without any (AUT-3875)', () => {
    const where = buildPickListWhere('tenant-1', 'site-1', window, {
      approval: 'waiting',
    });
    expect(JSON.stringify(where.AND)).toContain('{"id":{"in":[]}}');
  });
});
