import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectSiteRanked,
  documentPrefixFilter,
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
import { customerMatchWhere, customerNameWhere } from './customer-match.js';
import { customerLabel, joinParts } from './search-format.js';
import { vehicleMatchWhere } from './vehicle-match.js';

const SELECT = {
  id: true,
  order_number: true,
  site_id: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  vehicle: { select: { make: true, model: true, plate: true } },
} as const;
const ORDER_BY: Prisma.WorkshopOrderOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type WorkshopOrderRow = {
  id: string;
  order_number: string;
  site_id: string | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
  vehicle: { make: string; model: string; plate: string | null };
};

/** AUT-4024: "Bauer Astra": each word hits the customer name or the car; contains tier only. */
function crossFieldWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.WorkshopOrderWhereInput | null {
  if (tier !== 'contains' || query.terms.length < 2) return null;
  if (query.kind !== 'name' && query.kind !== 'plate') return null;
  return {
    AND: query.terms.map((term) => ({
      OR: [
        {
          customer: {
            ...customerNameWhere(tier, [term]),
            tenant_id: tenantId,
          },
        },
        {
          vehicle: {
            tenant_id: tenantId,
            OR: [
              { make: tierFilter(tier, term) },
              { model: tierFilter(tier, term) },
              { plate: tierFilter(tier, term) },
            ],
          },
        },
      ],
    })),
  };
}

function matchWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
  restricted: boolean,
): Prisma.WorkshopOrderWhereInput | null {
  const or: Prisma.WorkshopOrderWhereInput[] = [];
  if (query.kind === 'uuid') or.push({ id: query.text.toLowerCase() });
  for (const filter of documentNumberFilters(tier, query)) {
    or.push({ order_number: filter });
  }
  // AUT-4041: the tag on the key in hand; an address or phone number is never one.
  if (query.kind !== 'email' && query.kind !== 'phone') {
    or.push({ key_tag: tierFilter(tier, query.text) });
  }
  const prefix = documentPrefixFilter(query.documentPrefix);
  if (prefix) or.push({ order_number: prefix });
  const vehicle = vehicleMatchWhere(query, tier);
  if (vehicle) or.push({ vehicle: { ...vehicle, tenant_id: tenantId } });
  const customer = customerMatchWhere(query, tier, restricted);
  if (customer) or.push({ customer: { ...customer, tenant_id: tenantId } });
  const combined = crossFieldWhere(tenantId, query, tier);
  if (combined) or.push(combined);
  return or.length > 0 ? { OR: or } : null;
}

function toResult({ row, score }: ScoredRow<WorkshopOrderRow>): SearchResult {
  const vehicle = `${row.vehicle.make} ${row.vehicle.model}`.trim();
  return {
    type: 'workshop_order',
    id: row.id,
    title: row.order_number,
    subtitle: joinParts([
      row.customer ? customerLabel(row.customer) : null,
      vehicle,
      row.vehicle.plate,
    ]),
    href: `/workshop/orders/${row.id}`,
    score,
    ...(row.site_id ? { siteId: row.site_id } : {}),
  };
}

export class WorkshopOrderSearchProvider implements SearchProvider {
  readonly type = 'workshop_order';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.workshop_order);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const restricted = ctx.role === 'TECH';
    const rows = await collectSiteRanked<WorkshopOrderRow>(
      ctx.limit,
      await ctx.getSiteScope(),
      async (tier, siteIds) => {
        const match = matchWhere(ctx.tenantId, ctx.query, tier, restricted);
        if (!match) return [];
        return this.prisma.workshopOrder.findMany({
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
