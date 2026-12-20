import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma, StockTransferStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectSiteRanked,
  documentNumberFilters,
  tierFilter,
  tiersFor,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import type {
  ParsedSearchQuery,
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { joinParts } from './search-format.js';

const SELECT = {
  id: true,
  transfer_number: true,
  status: true,
  from_site_id: true,
  to_site_id: true,
  from_site: { select: { name: true } },
  to_site: { select: { name: true } },
} as const;
const ORDER_BY: Prisma.StockTransferOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type StockTransferRow = {
  id: string;
  transfer_number: string;
  status: StockTransferStatus;
  from_site_id: string;
  to_site_id: string;
  from_site: { name: string };
  to_site: { name: string };
};

function matchWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.StockTransferWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  const or: Prisma.StockTransferWhereInput[] = documentNumberFilters(
    tier,
    query,
  ).map((filter) => ({ transfer_number: filter }));
  if (query.kind === 'name' || query.kind === 'plate') {
    // A site name finds the transfers that leave from or arrive at that site.
    const name = tierFilter(tier, query.text);
    or.push(
      { from_site: { tenant_id: tenantId, name } },
      { to_site: { tenant_id: tenantId, name } },
    );
  }
  return or.length > 1 ? { OR: or } : (or[0] ?? null);
}

/** Subtitle is `STATUS · From → To`; the web localizes the leading status value. */
function toResult(
  { row, score }: ScoredRow<StockTransferRow>,
  activeSiteId: string | null,
): SearchResult {
  return {
    type: 'stock_transfer',
    id: row.id,
    title: row.transfer_number,
    subtitle: joinParts([
      row.status,
      `${row.from_site.name} → ${row.to_site.name}`,
    ]),
    href: `/stock-transfers/${row.id}`,
    score,
    // An incoming transfer ranks like an outgoing one at the active site.
    siteId: row.to_site_id === activeSiteId ? row.to_site_id : row.from_site_id,
  };
}

/** Hits are limited to transfers whose source or destination site the caller is a member of. */
export class StockTransferSearchProvider implements SearchProvider {
  readonly type = 'stock_transfer';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.stock_transfer);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const scope = await ctx.getSiteScope();
    const rows = await collectSiteRanked<StockTransferRow>(
      ctx.limit,
      scope,
      async (tier, siteIds) => {
        const match = matchWhere(ctx.tenantId, ctx.query, tier);
        if (!match) return [];
        return this.prisma.stockTransfer.findMany({
          where: {
            AND: [
              match,
              {
                OR: [
                  { from_site_id: { in: siteIds } },
                  { to_site_id: { in: siteIds } },
                ],
              },
            ],
            tenant_id: ctx.tenantId,
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        });
      },
      tiersFor(ctx.query),
    );
    // A transfer between two member sites matches the active-site and the other-sites query: keep the first.
    const seen = new Set<string>();
    return rows
      .filter(({ row }) => !seen.has(row.id) && seen.add(row.id))
      .map((row) => toResult(row, scope.activeSiteId));
  }
}
