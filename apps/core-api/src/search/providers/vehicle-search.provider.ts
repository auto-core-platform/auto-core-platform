import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import { CustomFieldEntity, type Prisma } from '@prisma/client';
import { MAX_CUSTOM_FIELDS_PER_ENTITY } from '../../custom-fields/custom-fields.constants.js';
import { buildCustomFieldSearchClauses } from '../../custom-fields/custom-field-search.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { normalizePlate } from '../../vehicle/vehicle-plate.util.js';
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
  plateFuzzy,
} from '../fuzzy-match.js';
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

/** CRM vehicle identity is tenant-wide (ADR-0022); dealer stock lots are a separate type. */
export class VehicleSearchProvider implements SearchProvider {
  readonly type = 'vehicle';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.vehicle);

  constructor(private readonly prisma: PrismaService) {}

  /** Searchable VEHICLE custom fields (AUT-2191); empty when the tenant has custom fields disabled. */
  private async customFieldClauses(
    ctx: SearchContext,
  ): Promise<Prisma.VehicleWhereInput[]> {
    if (ctx.query.kind === 'uuid') return [];
    const definitions = await this.prisma.customFieldDefinition.findMany({
      where: {
        tenant_id: ctx.tenantId,
        entity: CustomFieldEntity.VEHICLE,
        archived: false,
        searchable: true,
        tenant: { custom_fields_enabled: true },
      },
      take: MAX_CUSTOM_FIELDS_PER_ENTITY,
      select: {
        key: true,
        type: true,
        options: true,
        archived: true,
        searchable: true,
      },
    });
    return buildCustomFieldSearchClauses(definitions, ctx.query.text);
  }

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const customFieldClauses = await this.customFieldClauses(ctx);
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
        if (match) clauses.push(match);
        if (externalIds.length > 0) clauses.push({ id: { in: externalIds } });
        if (tier === 'contains') clauses.push(...customFieldClauses);
        if (clauses.length === 0) return [];
        return this.prisma.vehicle.findMany({
          where: {
            ...(clauses.length === 1 ? clauses[0] : { OR: clauses }),
            tenant_id: ctx.tenantId,
            inventory_role: 'CUSTOMER',
          },
          select: VEHICLE_SEARCH_SELECT,
          orderBy: VEHICLE_SEARCH_ORDER_BY,
          take: ctx.limit,
        });
      },
    );
    const rows = await appendFuzzyMatches<VehicleSearchRow>({
      limit: ctx.limit,
      exact,
      ...plateFuzzy(ctx.query, (row: VehicleSearchRow) =>
        row.plate ? normalizePlate(row.plate) : null,
      ),
      fetchCandidates: (anchors, take) =>
        this.prisma.vehicle.findMany({
          where: {
            tenant_id: ctx.tenantId,
            inventory_role: 'CUSTOMER',
            OR: anchorConditions<Prisma.VehicleWhereInput>(
              ['plate_normalized'],
              anchors,
            ),
          },
          select: VEHICLE_SEARCH_SELECT,
          orderBy: VEHICLE_SEARCH_ORDER_BY,
          take,
        }),
    });
    return rows.map(toResult);
  }
}
