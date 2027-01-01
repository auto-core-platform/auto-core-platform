import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { parsePersonFilter } from '../employee/responsible-employee.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { BLOCKER_SORT_FIELD } from './workshop-order-blocker-sort.js';

/** Every `sortField` the offset order list sorts by; `openedAt` is the list's column name for `createdAt`. */
const ORDER_LIST_SORT_FIELDS = new Set([
  'createdAt',
  'openedAt',
  'orderNo',
  'order_number',
  'id',
  'customer',
  'vehicle',
  'status',
  'scheduledStartAt',
  'plate',
  'mechanicId',
  BLOCKER_SORT_FIELD,
]);

/** An unknown field is refused instead of answered in the default order (AUT-4025). */
export function assertWorkshopOrderSortField(sortField?: string): void {
  if (sortField && !ORDER_LIST_SORT_FIELDS.has(sortField)) {
    throw new BadRequestException({
      code: 'LIST_SORT_UNSUPPORTED',
      message: 'This list cannot be sorted by this field.',
    });
  }
}

/**
 * A sort whose empty rows stay at the end in both directions. Prisma's `nulls: 'last'` does not reach a required
 * column behind an optional relation (mechanic name), and a plate can also be an empty string: the list is read as
 * the rows with a value, then the rows without.
 */
export type EmptyLastSort = {
  filled: Prisma.WorkshopOrderWhereInput;
  empty: Prisma.WorkshopOrderWhereInput;
  orderBy: Prisma.WorkshopOrderOrderByWithRelationInput[];
};

export function emptyLastSort(
  sortField: string | undefined,
  direction: 'asc' | 'desc',
): EmptyLastSort | undefined {
  if (sortField === 'plate') {
    return {
      filled: {
        vehicle: { AND: [{ plate: { not: null } }, { plate: { not: '' } }] },
      },
      empty: { vehicle: { OR: [{ plate: null }, { plate: '' }] } },
      orderBy: [{ vehicle: { plate: direction } }, { id: 'asc' }],
    };
  }
  if (sortField === 'mechanicId') {
    return {
      filled: { mechanic_id: { not: null } },
      empty: { mechanic_id: null },
      orderBy: [
        { mechanic: { name: direction } },
        // Two mechanics of the same name stay apart.
        { mechanic_id: direction },
        { id: 'asc' },
      ],
    };
  }
  return undefined;
}

/** One offset page of an {@link EmptyLastSort}. */
export async function findEmptyLastPage<T extends Prisma.WorkshopOrderInclude>(
  prisma: PrismaService,
  scope: { tenant_id: string; site_id: string },
  where: Prisma.WorkshopOrderWhereInput,
  sort: EmptyLastSort,
  page: { skip: number; pageSize: number; include: T },
) {
  const scoped = (segment: Prisma.WorkshopOrderWhereInput) => ({
    tenant_id: scope.tenant_id,
    site_id: scope.site_id,
    AND: [where, segment],
  });
  const filled = await prisma.workshopOrder.findMany({
    where: scoped(sort.filled),
    include: page.include,
    orderBy: sort.orderBy,
    skip: page.skip,
    take: page.pageSize,
  });
  if (filled.length === page.pageSize) return filled;

  const filledTotal = await prisma.workshopOrder.count({
    where: scoped(sort.filled),
  });
  const empty = await prisma.workshopOrder.findMany({
    where: scoped(sort.empty),
    include: page.include,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: Math.max(0, page.skip - filledTotal),
    take: page.pageSize - filled.length,
  });
  return [...filled, ...empty];
}

/** A person filter on one of the order's employee columns; `none` keeps the orders without one. */
export function buildPersonWhere(
  column: 'mechanic_id' | 'service_advisor_id',
  value: string,
): Prisma.WorkshopOrderWhereInput {
  const { ids, none } = parsePersonFilter(value);
  const conditions: Prisma.WorkshopOrderWhereInput[] = [
    ...(ids.length > 0 ? [{ [column]: { in: ids } }] : []),
    ...(none ? [{ [column]: null }] : []),
  ];
  // "Mine" of a user without an employee: nothing, never everything.
  return conditions.length > 0 ? { OR: conditions } : { id: { in: [] } };
}
