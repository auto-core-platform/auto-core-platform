import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';
import { STORAGE_FEE_LINE_SELECT } from './tyre-storage-fee.helpers.js';
import { buildTyreSetListOrderBy } from './tyre-set-list.sort.js';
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
        first_name: true;
        last_name: true;
        company_name: true;
        phone: true;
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
    first_name: canReadCustomer,
    last_name: canReadCustomer,
    company_name: canReadCustomer,
    phone: canReadCustomer,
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

/** Paginated tyre-set list (REST page index or MCP row skip). */
export async function queryTyreSetsForList<T>(
  prisma: Pick<PrismaService, '$transaction' | 'tyreSet'>,
  tenantId: string,
  siteId: string,
  query: TyreSetListQueryDto | TyreSetListQuery,
  toResponse: (row: TyreSetListRow) => T,
  canReadCustomer: boolean,
  feeOpenClauses?: TyreSetFeeOpenClauses,
): Promise<{
  data: T[];
  meta: { total: number; page: number; pageSize: number; pageCount: number };
}> {
  const page = query.page && query.page > 0 ? query.page : 1;
  const pageSize =
    query.pageSize && query.pageSize > 0 ? Math.min(query.pageSize, 100) : 25;
  const skip = tyreSetListSkipOffset(query, pageSize);
  const where = buildTyreSetListWhere(tenantId, siteId, query, feeOpenClauses);

  const [total, rows] = await prisma.$transaction([
    prisma.tyreSet.count({ where }),
    prisma.tyreSet.findMany({
      where,
      include: tyreSetListInclude(canReadCustomer),
      orderBy: buildTyreSetListOrderBy(query.sortField, query.sortDirection),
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
