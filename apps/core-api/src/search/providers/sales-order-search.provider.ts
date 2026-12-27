import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectSiteRanked,
  documentNumberFilters,
  tiersFor,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import { FUZZY_CANDIDATE_LIMIT } from '../fuzzy-match.js';
import type {
  ParsedSearchQuery,
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { findSalesOrderIdsByCompactNumber } from '../../sales/sales-order/sales-order-search-where.js';
import { customerMatchWhere } from './customer-match.js';
import { customerLabel, joinParts } from './search-format.js';
import { vehicleMatchWhere } from './vehicle-match.js';

const SELECT = {
  id: true,
  order_number: true,
  site_id: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  vehicle: { select: { plate: true } },
} as const;
const ORDER_BY: Prisma.SalesOrderOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type SalesOrderRow = {
  id: string;
  order_number: string;
  site_id: string | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  };
  vehicle: { plate: string | null } | null;
};

function matchWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
  numberIds: readonly string[],
): Prisma.SalesOrderWhereInput | null {
  const or: Prisma.SalesOrderWhereInput[] = [];
  if (query.kind === 'uuid') or.push({ id: query.text.toLowerCase() });
  for (const filter of documentNumberFilters(tier, query)) {
    or.push({ order_number: filter });
  }
  if (tier === 'contains' && numberIds.length > 0) {
    or.push({ id: { in: [...numberIds] } });
  }
  const vehicle = vehicleMatchWhere(query, tier);
  if (vehicle) or.push({ vehicle: { ...vehicle, tenant_id: tenantId } });
  const customer = customerMatchWhere(query, tier, false);
  if (customer) or.push({ customer: { ...customer, tenant_id: tenantId } });
  return or.length > 0 ? { OR: or } : null;
}

function toResult({ row, score }: ScoredRow<SalesOrderRow>): SearchResult {
  return {
    type: 'sales_order',
    id: row.id,
    title: row.order_number,
    subtitle: joinParts([customerLabel(row.customer), row.vehicle?.plate]),
    href: `/sales-orders/${row.id}`,
    score,
    ...(row.site_id ? { siteId: row.site_id } : {}),
  };
}

export class SalesOrderSearchProvider implements SearchProvider {
  readonly type = 'sales_order';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.sales_order);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const scope = await ctx.getSiteScope();
    // Numbers typed without separators (`so20260001`, AUT-3365).
    const numberIds = await findSalesOrderIdsByCompactNumber(
      this.prisma,
      { tenantId: ctx.tenantId, siteIds: scope.siteIds },
      ctx.query.text,
      FUZZY_CANDIDATE_LIMIT,
    );
    const rows = await collectSiteRanked<SalesOrderRow>(
      ctx.limit,
      scope,
      async (tier, siteIds) => {
        const match = matchWhere(ctx.tenantId, ctx.query, tier, numberIds);
        if (!match) return [];
        return this.prisma.salesOrder.findMany({
          where: {
            ...match,
            tenant_id: ctx.tenantId,
            site_id: { in: siteIds },
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        });
      },
      tiersFor(ctx.query),
    );
    return rows.map(toResult);
  }
}
