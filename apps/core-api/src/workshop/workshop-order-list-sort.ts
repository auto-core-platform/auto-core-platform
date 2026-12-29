import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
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

/** Marks "orders without a mechanic" in `mechanicIds`. */
const NO_MECHANIC = 'none';

const MECHANIC_VALUE =
  '(none|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';

export const MECHANIC_IDS_PATTERN = new RegExp(
  `^${MECHANIC_VALUE}(,${MECHANIC_VALUE})*$`,
);

/** The "Mechaniker" filter on the order's mechanic; `none` keeps the orders without one. */
export function buildMechanicWhere(
  mechanicIds: string,
): Prisma.WorkshopOrderWhereInput {
  const values = mechanicIds.split(',');
  const ids = values.filter((value) => value !== NO_MECHANIC);
  const conditions: Prisma.WorkshopOrderWhereInput[] = [
    ...(ids.length > 0 ? [{ mechanic_id: { in: ids } }] : []),
    ...(ids.length < values.length ? [{ mechanic_id: null }] : []),
  ];
  return { OR: conditions };
}
