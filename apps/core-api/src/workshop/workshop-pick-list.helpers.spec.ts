import { WorkshopOrderStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { buildPickListOrderBy, buildPickListWhere, executePickList } from './workshop-pick-list.helpers.js';

function makePrisma(rows: unknown[] = [], count = rows.length) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const countFn = jest.fn().mockResolvedValue(count);
  return {
    findMany,
    count: countFn,
    prisma: asFake<PrismaService>({
      workshopOrder: asFake<PrismaService["workshopOrder"]>({ findMany, count: countFn }),
    }),
  };
}

describe('workshop pick list (AUT-2051)', () => {
  it('scopes to tenant and site, pick-eligible statuses and an open catalog PART line', () => {
    const where = buildPickListWhere('tenant-1', 'site-1');
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      status: {
        in: [WorkshopOrderStatus.INTAKE, WorkshopOrderStatus.IN_PROGRESS],
      },
    });
    expect(JSON.stringify(where.tasks)).toContain('"catalog_item_id":{"not":null}');
    expect(JSON.stringify(where.tasks)).toContain('"notIn":["STAGED","CONSUMED","CANCELLED"]');
  });

  it.each([
    ['partial', true],
    ['open', false],
  ])('narrows to the %s pick state (AUT-2043)', (pickState, hasStaged) => {
    const where = buildPickListWhere('tenant-1', 'site-1', undefined, pickState);
    const facet = JSON.stringify(where.AND);
    expect(facet).toContain('"in":["STAGED","CONSUMED"]');
    expect(facet.includes('"NOT"')).toBe(!hasStaged);
    // The open-line rule of the queue stays in place.
    expect(JSON.stringify(where.tasks)).toContain('"notIn":["STAGED","CONSUMED","CANCELLED"]');
  });

  it.each([undefined, '', 'open,partial'])('keeps every order for the pick state %p', (pickState) => {
    expect(buildPickListWhere('tenant-1', 'site-1', undefined, pickState).AND).toBeUndefined();
  });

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
    expect(result.meta).toEqual({ total: 205, page: 2, pageSize: 10, pageCount: 21 });
  });

  it.each(['orderNo', 'pickProgress'])(
    'loads the tenant-scoped live reservations with the page sorted by %s (AUT-4076)',
    async (sortField) => {
      const { prisma, findMany } = makePrisma([], 0);
      await executePickList(prisma, 'tenant-1', 'site-1', { sortField });
      const where = { tenant_id: 'tenant-1', status: { not: 'CANCELLED' } };
      expect(findMany.mock.calls.at(-1)?.[0]).toMatchObject({
        include: { tasks: { include: { line_items: { include: { parts_reservations: { where } } } } } },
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
      { id: 'small', createdAt: created, tasks: [{ line_items: [{ id: 'a' }] }] },
      { id: 'big', createdAt: created, tasks: [{ line_items: [{ id: 'b' }, { id: 'c' }] }] },
    ];
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(ranking)
      .mockResolvedValueOnce([
        { id: 'small', tasks: [], customer: null, vehicle: null },
        { id: 'big', tasks: [], customer: null, vehicle: null },
      ]);
    const prisma = asFake<PrismaService>({ workshopOrder: asFake<PrismaService["workshopOrder"]>({ findMany, count: jest.fn() }) });
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {
      sortField: 'pickProgress',
      sortDirection: 'desc',
      pageSize: 1,
    });
    expect(result.data.map((order) => order.id)).toEqual(['big']);
    expect(result.meta.total).toBe(2);
    expect(findMany.mock.calls[1][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      id: { in: ['big'] },
    });
  });

  it('defaults to urgency: running first, earliest start, no start last (AUT-2049)', () => {
    expect(buildPickListOrderBy(undefined)).toEqual([
      { status: 'desc' },
      { scheduled_start_at: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(buildPickListOrderBy('unknown')).toEqual(buildPickListOrderBy(undefined));
  });

  it.each([
    ['mechanic', { mechanic: { name: 'desc' } }],
    ['plate', { vehicle: { plate: 'desc' } }],
    ['openedAt', { createdAt: 'desc' }],
  ])('sorts by %s in the database', (field, expected) => {
    expect(buildPickListOrderBy(field, 'desc')[0]).toEqual(expected);
  });

  it('returns the mechanic name instead of the relation', async () => {
    const { prisma } = makePrisma([
      { id: 'o-1', tasks: [], customer: null, vehicle: null, mechanic: { name: 'Lukas Hofer' } },
    ]);
    const result = await executePickList(prisma, 'tenant-1', 'site-1', {});
    expect(result.data[0]).toMatchObject({ id: 'o-1', mechanic_name: 'Lukas Hofer' });
    expect(result.data[0]).not.toHaveProperty('mechanic');
  });
});
