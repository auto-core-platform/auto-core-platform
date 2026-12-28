import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import { CustomFieldEntity, type Prisma } from '@prisma/client';
import { buildCustomFieldSearchClauses } from '../../custom-fields/custom-field-search.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { normalizePlate } from '../../vehicle/vehicle-plate.util.js';
import {
  vehicleSearchFilters,
  vehicleSearchOptionsFor,
} from '../../vehicle/vehicle-query.builder.js';
import {
  collectMatches,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import type {
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  fuzzyFlag,
  nameFuzzy,
  plateFuzzy,
} from '../fuzzy-match.js';
import { findSearchableCustomFields } from './custom-field-definitions.js';
import { findMatchingExternalEntityIds } from './external-id-match.js';
import { joinParts } from './search-format.js';
import { vehicleMatchWhere } from './vehicle-match.js';

export const VEHICLE_SEARCH_SELECT = {
  id: true,
  make: true,
  model: true,
  plate: true,
  vin: true,
  site_id: true,
} as const;
export const VEHICLE_SEARCH_ORDER_BY: Prisma.VehicleOrderByWithRelationInput[] =
  [{ updatedAt: 'desc' }, { id: 'asc' }];

export type VehicleSearchRow = {
  id: string;
  make: string;
  model: string;
  plate: string | null;
  vin: string | null;
  site_id: string | null;
};

export function vehicleTitle(row: VehicleSearchRow): string {
  return `${row.make} ${row.model}`.trim();
}

export function vehicleSubtitle(row: VehicleSearchRow): string | null {
  return joinParts([row.plate, row.vin]);
}

function toResult({
  row,
  score,
  fuzzy,
}: ScoredRow<VehicleSearchRow>): SearchResult {
  return {
    type: 'vehicle',
    id: row.id,
    title: vehicleTitle(row),
    subtitle: vehicleSubtitle(row),
    href: `/vehicles/${row.id}`,
    score,
    ...fuzzyFlag({ fuzzy }),
  };
}

type VehicleFuzzyRow = VehicleSearchRow & {
  customer?: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

const VEHICLE_FUZZY_SELECT = {
  ...VEHICLE_SEARCH_SELECT,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
} as const;

/** Typo tolerance: one differing character for a plate, similar make, model or owner name for words. */
function vehicleFuzzy(query: SearchContext['query']) {
  if (query.kind === 'plate') {
    return plateFuzzy(query, (row: VehicleFuzzyRow) =>
      row.plate ? normalizePlate(row.plate) : null,
    );
  }
  return nameFuzzy(query, (row: VehicleFuzzyRow) => [
    row.make,
    row.model,
    row.customer?.first_name,
    row.customer?.last_name,
    row.customer?.company_name,
  ]);
}

/** Contains tier: everything the vehicle list finds, so the list and Strg+K agree (AUT-3640). */
function listSearchClauses(
  ctx: SearchContext,
  tier: MatchTier,
): Prisma.VehicleWhereInput[] {
  if (tier !== 'contains' || ctx.query.kind === 'uuid') return [];
  return [
    {
      OR: vehicleSearchFilters(
        ctx.query.text,
        vehicleSearchOptionsFor(ctx.role),
      ),
    },
  ];
}

/** CRM vehicle identity is tenant-wide (ADR-0022); dealer stock lots are a separate type. */
export class VehicleSearchProvider implements SearchProvider {
  readonly type = 'vehicle';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.vehicle);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const customFieldClauses = buildCustomFieldSearchClauses(
      await findSearchableCustomFields(
        this.prisma,
        ctx,
        CustomFieldEntity.VEHICLE,
      ),
      ctx.query.text,
    );
    const exact = await collectMatches<
      VehicleSearchRow,
      { tier: MatchTier; match: Prisma.VehicleWhereInput | null }
    >(
      ctx,
      (tier) => ({ tier, match: vehicleMatchWhere(ctx.query, tier) }),
      async ({ tier, match }) => {
        const externalIds = await findMatchingExternalEntityIds(
          this.prisma,
          ctx,
          'VEHICLE',
          tier,
        );
        const clauses: Prisma.VehicleWhereInput[] = [];
        // The list search covers the contains tier of `match`, so only one of the two is sent.
        const list = listSearchClauses(ctx, tier);
        if (list.length > 0) clauses.push(...list);
        else if (match) clauses.push(match);
        if (externalIds.length > 0) clauses.push({ id: { in: externalIds } });
        if (tier === 'contains') clauses.push(...customFieldClauses);
        if (clauses.length === 0) return [];
        return this.prisma.vehicle.findMany({
          where: {
            ...(clauses.length === 1 ? clauses[0] : { OR: clauses }),
            tenant_id: ctx.tenantId,
            inventory_role: 'CUSTOMER',
            decommissioned_at: null,
          },
          select: VEHICLE_SEARCH_SELECT,
          orderBy: VEHICLE_SEARCH_ORDER_BY,
          take: ctx.limit,
        });
      },
    );
    const find = (match: Prisma.VehicleWhereInput, take: number) =>
      this.prisma.vehicle.findMany({
        where: {
          tenant_id: ctx.tenantId,
          inventory_role: 'CUSTOMER',
          decommissioned_at: null,
          ...match,
        },
        select: VEHICLE_FUZZY_SELECT,
        orderBy: VEHICLE_SEARCH_ORDER_BY,
        take,
      });
    const rows = await appendFuzzyMatches<VehicleFuzzyRow>({
      limit: ctx.limit,
      exact,
      ...vehicleFuzzy(ctx.query),
      fetchCandidates: (anchors, take) =>
        find(
          {
            OR:
              ctx.query.kind === 'plate'
                ? anchorConditions<Prisma.VehicleWhereInput>(
                    ['plate_normalized'],
                    anchors,
                  )
                : [
                    ...anchorConditions<Prisma.VehicleWhereInput>(
                      ['search_key'],
                      anchors,
                    ),
                    ...anchorConditions<Prisma.CustomerWhereInput>(
                      ['search_key'],
                      anchors,
                    ).map((customer) => ({ customer })),
                  ],
          },
          take,
        ),
      fetchPhonetic: (codes, take) =>
        find({ customer: { phonetic_codes: { hasEvery: codes } } }, take),
    });
    return rows.map(toResult);
  }
}
