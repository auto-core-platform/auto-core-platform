import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';
import { STORAGE_FEE_LINE_SELECT } from './tyre-storage-fee.helpers.js';
import {
  buildTyreSetListOrderBy,
  sortTyreSetIdsByCustomerName,
  type TyreSetListSortDirection,
} from './tyre-set-list.sort.js';
import {
  buildTyreSetListWhere,
  type TyreSetFeeOpenClauses,
  type TyreSetListQuery,
  tyreSetListSkipOffset,
} from './tyre-set-list.query.js';

type TyreSetListRow = Prisma.TyreSetGetPayload<{
  include: {
    customer: {
      select: {
        type: true;
        first_name: true;
        last_name: true;
        company_name: true;
        phone: true;
        further_phones: true;
        email: true;
      };
    };
    vehicle: { select: { plate: true; customer_id: true } };
    location: { select: { code: true } };
    storage_fee_line: typeof STORAGE_FEE_LINE_SELECT;
  };
}>;

/**
 * Customer columns are read only with `customer.read` (defense in depth next to the mapper projection). The
 * flag is typed `boolean`, so the row type still lists the columns; the mapper never reads them without it.
 */
export function tyreSetCustomerSelect(canReadCustomer: boolean) {
  return {
    // Prisma rejects a select without a truthy value; the id is not customer data.
    id: true,
    type: canReadCustomer,
    first_name: canReadCustomer,
    last_name: canReadCustomer,
    company_name: canReadCustomer,
    phone: canReadCustomer,
    further_phones: canReadCustomer,
    email: canReadCustomer,
  } satisfies Prisma.CustomerSelect;
}

export function tyreSetListInclude(canReadCustomer: boolean) {
  return {
    customer: { select: tyreSetCustomerSelect(canReadCustomer) },
    vehicle: { select: { plate: true, customer_id: true } },
    location: { select: { code: true } },
    storage_fee_line: STORAGE_FEE_LINE_SELECT,
  } satisfies Prisma.TyreSetInclude;
}

async function readPageByCustomerName(
  prisma: Pick<PrismaService, 'tyreSet'>,
  where: Prisma.TyreSetWhereInput,
  include: ReturnType<typeof tyreSetListInclude>,
  page: { direction?: TyreSetListSortDirection; skip: number; take: number },
): Promise<[number, TyreSetListRow[]]> {
  const names = await prisma.tyreSet.findMany({
    where,
    select: {
      id: true,
      customer: {
        select: {
          type: true,
          first_name: true,
          last_name: true,
          company_name: true,
        },
      },
    },
  });
  const ids = sortTyreSetIdsByCustomerName(names, page.direction).slice(
    page.skip,
    page.skip + page.take,
  );
  const rows = await prisma.tyreSet.findMany({
    where: { AND: [where, { id: { in: ids } }] },
    include,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return [names.length, ids.flatMap((id) => byId.get(id) ?? [])];
}

/** Paginated tyre-set list (REST page index or MCP row skip). */
export async function queryTyreSetsForList<T>(
  prisma: Pick<PrismaService, '$transaction' | 'tyreSet'>,
  tenantId: string,
  siteId: string,
  query: TyreSetListQueryDto | TyreSetListQuery,
  toResponse: (row: TyreSetListRow) => T,
  canReadCustomer: boolean,
  feeOpenClauses?: TyreSetFeeOpenClauses,
  conditionIds?: string[] | null,
): Promise<{
  data: T[];
  meta: { total: number; page: number; pageSize: number; pageCount: number };
}> {
  const page = query.page && query.page > 0 ? query.page : 1;
  const pageSize =
    query.pageSize && query.pageSize > 0 ? Math.min(query.pageSize, 100) : 25;
  const skip = tyreSetListSkipOffset(query, pageSize);
  const where = buildTyreSetListWhere(
    tenantId,
    siteId,
    query,
    feeOpenClauses,
    conditionIds,
  );

  const include = tyreSetListInclude(canReadCustomer);
  // Without `customer.read` the order must not follow names either: it falls back to last changed.
  const [total, rows] =
    query.sortField === 'customerName' && canReadCustomer
      ? await readPageByCustomerName(prisma, where, include, {
          direction: query.sortDirection,
          skip,
          take: pageSize,
        })
      : await prisma.$transaction([
          prisma.tyreSet.count({ where }),
          prisma.tyreSet.findMany({
            where,
            include,
            orderBy: buildTyreSetListOrderBy(
              query.sortField,
              query.sortDirection,
            ),
            skip,
            take: pageSize,
          }),
        ]);

  return {
    data: rows.map((row) => toResponse(row)),
    meta: {
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}
