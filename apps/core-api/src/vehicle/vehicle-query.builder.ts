import { Prisma, VehicleInventoryRole } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizePlate } from './vehicle-plate.util.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';

export interface VehiclePaginationParams {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
}

/** List filter: customer vehicles, dealer stock (USED/NEW/DEMO), both (AUT-1758) or the retired ones (AUT-3642). */
export const VEHICLE_KINDS = [
  'customer',
  'stock',
  'all',
  'decommissioned',
] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

const STOCK_ROLES = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
];

/**
 * Kind predicate on the role the caller actually sees. The list projection nulls the dealer role of stock parked
 * outside the caller's sites (ruling 48), so `stock` only matches lots on authorized sites and `customer` also
 * takes the stock the caller cannot see (it is listed with `inventory_role: null`).
 * Retired vehicles only show under `decommissioned`.
 */
export function vehicleKindWhere(
  kind: VehicleKind | undefined,
  authorizedSiteIds: readonly string[],
): Prisma.VehicleWhereInput[] {
  if (kind === 'decommissioned') return [{ decommissioned_at: { not: null } }];
  const active: Prisma.VehicleWhereInput = { decommissioned_at: null };
  const sites = [...authorizedSiteIds];
  const stockOnVisibleLot: Prisma.VehicleWhereInput = {
    inventory_role: { in: STOCK_ROLES },
    location_id: { not: null },
    site_id: { in: sites },
  };
  if (kind === 'stock') return [active, stockOnVisibleLot];
  if (kind === 'customer') {
    return [
      active,
      {
        OR: [
          { inventory_role: VehicleInventoryRole.CUSTOMER },
          {
            inventory_role: { in: STOCK_ROLES },
            OR: [
              { location_id: null },
              { site_id: null },
              { site_id: { notIn: sites } },
            ],
          },
        ],
      },
    ];
  }
  return [active];
}

/** Common short forms typed at the counter that are no substring of the stored make. */
const MAKE_SEARCH_ALIASES: Record<string, string> = { vw: 'Volkswagen' };

/** Bounds the query size: each word adds ~9 bind parameters (twice per request). */
const MAX_SEARCH_WORDS = 5;

export class VehicleQueryBuilder {
  static readonly DEFAULT_PAGE = 1;
  static readonly DEFAULT_PAGE_SIZE = 50;
  /** Larger requests are clamped, not rejected (AUT-807): a client that walks pages cannot pull big pages. */
  static readonly MAX_PAGE_SIZE = 50;
  static readonly DEFAULT_SORT_DIRECTION = 'desc' as const;

  static buildWhere(
    tenantId: string,
    search?: string,
    kind?: VehicleKind,
    authorizedSiteIds: readonly string[] = [],
  ): Prisma.VehicleWhereInput {
    const kindConditions = vehicleKindWhere(kind, authorizedSiteIds);
    const kindWhere: Prisma.VehicleWhereInput = kindConditions.length
      ? { AND: kindConditions }
      : {};
    if (!search) {
      return { tenant_id: tenantId, ...kindWhere };
    }

    // Same normalisation as the global search (AUT-662): "W 12345AB" / "w12345ab" find "W-12345AB",
    // and a VIN typed with spaces or hyphens still matches.
    const plateNormalized = normalizePlate(search);
    const vinCompact = search.replace(/[\s-]+/g, '');
    const normalizedFilters: Prisma.VehicleWhereInput[] = [];
    if (plateNormalized) {
      normalizedFilters.push({
        plate_normalized: { contains: escapeLike(plateNormalized) },
      });
    }
    if (vinCompact && vinCompact !== search) {
      normalizedFilters.push({
        vin: { contains: escapeLike(vinCompact), mode: 'insensitive' },
      });
    }

    const wholeTermFilters = VehicleQueryBuilder.termFilters(search);
    // AUT-1744: "VW Golf" / "Max Mustermann" – every word must hit some field (AND over words, OR over fields).
    // Kept as one more OR branch, so the whole-string match above (plates with spaces, VIN) still works and a
    // single word behaves exactly as before.
    const seen = new Set<string>();
    const words = search
      .split(/\s+/)
      .filter((word) => {
        const key = word.toLowerCase();
        if (!word || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_SEARCH_WORDS);
    const perWordFilters: Prisma.VehicleWhereInput[] =
      words.length > 1
        ? [
            {
              AND: words.map((word) => ({
                OR: VehicleQueryBuilder.termFilters(word, true),
              })),
            },
          ]
        : [];

    return {
      tenant_id: tenantId,
      ...kindWhere,
      OR: [...normalizedFilters, ...wholeTermFilters, ...perWordFilters],
    };
  }

  private static termFilters(
    term: string,
    withMakeAlias = false,
  ): Prisma.VehicleWhereInput[] {
    const alias = withMakeAlias
      ? MAKE_SEARCH_ALIASES[term.toLowerCase()]
      : undefined;
    const plateNormalized = normalizePlate(term);
    const plateFilters: Prisma.VehicleWhereInput[] =
      withMakeAlias && plateNormalized
        ? [{ plate_normalized: { contains: escapeLike(plateNormalized) } }]
        : [];
    const aliasFilters: Prisma.VehicleWhereInput[] = alias
      ? [{ make: { contains: escapeLike(alias), mode: 'insensitive' } }]
      : [];
    const filters: Prisma.VehicleWhereInput[] = [
      ...plateFilters,
      { make: { contains: escapeLike(term), mode: 'insensitive' } },
      ...aliasFilters,
      { model: { contains: escapeLike(term), mode: 'insensitive' } },
      { plate: { contains: escapeLike(term), mode: 'insensitive' } },
      { vin: { contains: escapeLike(term), mode: 'insensitive' } },
      { engine_code: { contains: escapeLike(term), mode: 'insensitive' } },
      {
        customer: {
          OR: [
            { first_name: { contains: escapeLike(term), mode: 'insensitive' } },
            { last_name: { contains: escapeLike(term), mode: 'insensitive' } },
            {
              company_name: { contains: escapeLike(term), mode: 'insensitive' },
            },
          ],
        },
      },
    ];
    return filters;
  }

  static computeOrderBy(
    sortField?: string,
    sortDirection: 'asc' | 'desc' = VehicleQueryBuilder.DEFAULT_SORT_DIRECTION,
  ): Prisma.VehicleOrderByWithRelationInput[] {
    return withIdTieBreak(
      VehicleQueryBuilder.primaryOrderBy(sortField, sortDirection),
    );
  }

  private static primaryOrderBy(
    sortField: string | undefined,
    sortDirection: 'asc' | 'desc',
  ): Prisma.VehicleOrderByWithRelationInput {
    switch (sortField) {
      case 'make':
        return { make: sortDirection };
      case 'model':
        return { model: sortDirection };
      case 'year':
        return { year: sortDirection };
      case 'plate':
        return { plate: sortDirection };
      case 'vin':
        return { vin: sortDirection };
      case 'customer':
        return { customer: { last_name: sortDirection } };
      default:
        return { createdAt: sortDirection };
    }
  }

  static resolvePagination(
    page?: number,
    pageSize?: number,
  ): VehiclePaginationParams {
    const resolvedPage = page && page > 0 ? page : this.DEFAULT_PAGE;
    const requestedSize =
      pageSize && pageSize > 0 ? pageSize : this.DEFAULT_PAGE_SIZE;
    const resolvedPageSize = Math.min(requestedSize, this.MAX_PAGE_SIZE);
    const skip = (resolvedPage - 1) * resolvedPageSize;

    return {
      page: resolvedPage,
      pageSize: resolvedPageSize,
      skip,
      take: resolvedPageSize,
    };
  }
}
