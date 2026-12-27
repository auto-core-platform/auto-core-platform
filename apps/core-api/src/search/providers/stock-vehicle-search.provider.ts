import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { DEALER_INVENTORY_ROLES } from '../../site/site.constants.js';
import {
  collectMatches,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  fuzzyFlag,
  nameFuzzy,
} from '../fuzzy-match.js';
import {
  loadStockSearchValues,
  stockVehicleSearchWhere,
} from '../../vehicle-stock/vehicle-stock-search.js';
import type {
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { vehicleSearchFilters } from '../../vehicle/vehicle-query.builder.js';
import { vehicleMatchWhere } from './vehicle-match.js';
import {
  VEHICLE_SEARCH_ORDER_BY,
  VEHICLE_SEARCH_SELECT,
  vehicleSubtitle,
  vehicleTitle,
  type VehicleSearchRow,
} from './vehicle-search.provider.js';

function toResult({
  row,
  score,
  fuzzy,
}: ScoredRow<VehicleSearchRow>): SearchResult {
  return {
    type: 'stock_vehicle',
    id: row.id,
    title: vehicleTitle(row),
    subtitle: vehicleSubtitle(row),
    href: `/vehicle-stock/${row.id}`,
    score,
    ...fuzzyFlag({ fuzzy }),
    ...(row.site_id ? { siteId: row.site_id } : {}),
  };
}

/**
 * Dealer stock lots. Like GET /api/vehicle-stock/:id (ADR-0022) they are visible for the active site only:
 * a lot of another site would open as a 404, so it is not returned.
 */
export class StockVehicleSearchProvider implements SearchProvider {
  readonly type = 'stock_vehicle';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.stock_vehicle);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const { activeSiteId, siteIds } = await ctx.getSiteScope();
    if (!activeSiteId || !siteIds.includes(activeSiteId)) return [];
    const scope = {
      tenant_id: ctx.tenantId,
      site_id: activeSiteId,
      inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
    };
    const find = (match: Prisma.VehicleWhereInput, take = ctx.limit) =>
      this.prisma.vehicle.findMany({
        where: { ...match, ...scope, stock_status: { not: null } },
        select: VEHICLE_SEARCH_SELECT,
        orderBy: VEHICLE_SEARCH_ORDER_BY,
        take,
      });
    const exact = await collectMatches<
      VehicleSearchRow,
      { tier: MatchTier; match: Prisma.VehicleWhereInput | null }
    >(
      ctx,
      (tier) => ({ tier, match: vehicleMatchWhere(ctx.query, tier) }),
      async ({ tier, match }) => {
        if (tier !== 'contains') return match ? find(match) : [];
        // The contains tier also matches everything the stock list search (AUT-3591) and the vehicle list find, so
        // "Skoda" finds a "Škoda" lot as the list does (AUT-3640).
        const stock = stockVehicleSearchWhere(
          ctx.query.text,
          await loadStockSearchValues(this.prisma, ctx.query.text, scope),
        );
        const list = { OR: vehicleSearchFilters(ctx.query.text) };
        return find({ OR: [...(match ? [match] : []), stock, list] });
      },
    );
    const rows = await appendFuzzyMatches<VehicleSearchRow>({
      limit: ctx.limit,
      exact,
      ...nameFuzzy(ctx.query, (row: VehicleSearchRow) => [row.make, row.model]),
      fetchCandidates: (anchors, take) =>
        find(
          {
            OR: anchorConditions<Prisma.VehicleWhereInput>(
              ['make', 'model'],
              anchors,
            ),
          },
          take,
        ),
    });
    return rows.map(toResult);
  }
}
