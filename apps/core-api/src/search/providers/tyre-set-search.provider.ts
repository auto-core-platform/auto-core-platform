import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { parseTyreSetResolveInput } from '../../tyre-storage/tyre-set-resolve.parser.js';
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
import { customerMatchWhere } from './customer-match.js';
import { customerLabel, joinParts } from './search-format.js';
import { vehicleMatchWhere } from './vehicle-match.js';

const LABEL_KINDS = new Set(['number', 'plate', 'name']);

const SELECT = {
  id: true,
  number: true,
  label: true,
  status: true,
  bin_label: true,
  site_id: true,
  location: { select: { code: true } },
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
} as const;

const ORDER_BY: Prisma.TyreSetOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type TyreSetRow = {
  id: string;
  number: string;
  label: string;
  status: string;
  bin_label: string | null;
  site_id: string;
  location: { code: string } | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  };
};

function labelWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.TyreSetWhereInput {
  return tier === 'contains'
    ? { AND: query.terms.map((term) => ({ label: tierFilter(tier, term) })) }
    : { label: tierFilter(tier, query.text) };
}

/** The 8-character code printed under the label's QR field is the start of the set id. */
function labelCodeWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.TyreSetWhereInput | null {
  const target = parseTyreSetResolveInput(query.text);
  return tier === 'exact' && target?.kind === 'code'
    ? { id: { startsWith: target.prefix } }
    : null;
}

function matchWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.TyreSetWhereInput | null {
  const or: Prisma.TyreSetWhereInput[] = [];
  if (query.kind === 'uuid') or.push({ id: query.text.toLowerCase() });
  const code = labelCodeWhere(query, tier);
  if (code) or.push(code);
  if (LABEL_KINDS.has(query.kind)) or.push(labelWhere(query, tier));
  for (const filter of documentNumberFilters(tier, query)) {
    or.push({ number: filter });
  }
  const vehicle = vehicleMatchWhere(query, tier);
  if (vehicle) or.push({ vehicle: { ...vehicle, tenant_id: tenantId } });
  const customer = customerMatchWhere(query, tier, false);
  if (customer) or.push({ customer: { ...customer, tenant_id: tenantId } });
  return or.length > 0 ? { OR: or } : null;
}

function toResult({ row, score }: ScoredRow<TyreSetRow>): SearchResult {
  const storedAt =
    row.status === 'IN_STORAGE'
      ? joinParts([row.location?.code, row.bin_label])
      : null;
  return {
    type: 'tyre_set',
    id: row.id,
    title: row.label,
    subtitle: joinParts([
      row.number,
      row.status,
      storedAt,
      customerLabel(row.customer),
    ]),
    href: `/workshop/tyre-storage/${row.id}`,
    score,
    siteId: row.site_id,
  };
}

/** Site-scoped like workshop orders; gated to roles with `tyre.set.read`. */
export class TyreSetSearchProvider implements SearchProvider {
  readonly type = 'tyre_set';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.tyre_set);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const rows = await collectSiteRanked<TyreSetRow>(
      ctx.limit,
      await ctx.getSiteScope(),
      async (tier, siteIds) => {
        const match = matchWhere(ctx.tenantId, ctx.query, tier);
        if (!match) return [];
        return this.prisma.tyreSet.findMany({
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
