import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { InventoryCountStatus, Prisma } from '@prisma/client';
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
  count_number: true,
  status: true,
  site_id: true,
  site: { select: { name: true } },
} as const;
const ORDER_BY: Prisma.InventoryCountOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type InventoryCountRow = {
  id: string;
  count_number: string;
  status: InventoryCountStatus;
  site_id: string;
  site: { name: string };
};

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.InventoryCountWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  const or: Prisma.InventoryCountWhereInput[] = documentNumberFilters(
    tier,
    query,
  ).map((filter) => ({ count_number: filter }));
  if (query.kind === 'name') {
    // The free-text description on the count sheet, e.g. "Jahresinventur Reifenlager".
    or.push({ description: tierFilter(tier, query.text) });
  }
  return or.length > 1 ? { OR: or } : (or[0] ?? null);
}

/** Subtitle is `STATUS · Site`; the web localizes the leading status value. */
function toResult({ row, score }: ScoredRow<InventoryCountRow>): SearchResult {
  return {
    type: 'inventory_count',
    id: row.id,
    title: row.count_number,
    subtitle: joinParts([row.status, row.site.name]),
    href: `/inventory-counts/${row.id}`,
    score,
    siteId: row.site_id,
  };
}

/** Stocktakes (IV-YYYY-NNNN), limited to the sites the caller is a member of. */
export class InventoryCountSearchProvider implements SearchProvider {
  readonly type = 'inventory_count';
  /** Same roles as `stock.count.read` (InventoryCountController.list). */
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.inventory_count);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const scope = await ctx.getSiteScope();
    const rows = await collectSiteRanked<InventoryCountRow>(
      ctx.limit,
      scope,
      async (tier, siteIds) => {
        const match = matchWhere(ctx.query, tier);
        if (!match) return [];
        return this.prisma.inventoryCount.findMany({
          where: {
            AND: [match],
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
