import type { Prisma } from '@prisma/client';
import {
  catalogCodeWhere,
  describeCodeMatch,
} from '../../inventory/catalog-code-match.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectMatches,
  tierFilter,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import type {
  ParsedSearchQuery,
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';

const NAME_OR_SKU_KINDS = new Set(['number', 'plate', 'name']);
const SELECT = {
  id: true,
  sku: true,
  name: true,
  ean: true,
  oem_normalized: true,
} as const;
const ORDER_BY: Prisma.CatalogItemOrderByWithRelationInput[] = [
  { name: 'asc' },
  { id: 'asc' },
];

type PartRow = {
  id: string;
  sku: string;
  name: string;
  ean: string | null;
  oem_normalized: string[];
};

/** Contains-tier names match word by word ("brake pad" finds "Pad, brake"); exact and prefix match the phrase. */
function nameWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.CatalogItemWhereInput {
  return tier === 'contains'
    ? { AND: query.terms.map((term) => ({ name: tierFilter(tier, term) })) }
    : { name: tierFilter(tier, query.text) };
}

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.CatalogItemWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  if (query.kind === 'email') return null;
  // Exact tier only; digits-only or VIN-like scanner input is not a name/SKU kind but may be an EAN/OEM number.
  const byCode = tier === 'exact' ? catalogCodeWhere(query.text) : [];
  if (!NAME_OR_SKU_KINDS.has(query.kind)) {
    return byCode.length > 0 ? { OR: byCode } : null;
  }
  return {
    OR: [
      { sku: tierFilter(tier, query.text) },
      nameWhere(query, tier),
      ...byCode,
    ],
  };
}

function toResult(
  { row, score }: ScoredRow<PartRow>,
  text: string,
): SearchResult {
  const via = describeCodeMatch(row, text);
  return {
    type: 'part',
    id: row.id,
    title: row.name,
    subtitle: via ? `${row.sku} · ${via.toUpperCase()} ${text}` : row.sku,
    href: `/inventory/${row.id}/ledger?sku=${encodeURIComponent(row.sku)}`,
    score,
  };
}

/** The catalog is tenant-wide (ADR-0022), so parts carry no site and are not site-ordered. */
export class PartSearchProvider implements SearchProvider {
  readonly type = 'part';
  readonly allowedRoles = ['OWNER', 'ADMIN', 'SALES', 'DEMO'] as const;

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const rows = await collectMatches<PartRow, Prisma.CatalogItemWhereInput>(
      ctx,
      (tier) => matchWhere(ctx.query, tier),
      (match) =>
        this.prisma.catalogItem.findMany({
          where: { ...match, tenant_id: ctx.tenantId },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        }),
    );
    return rows.map((row) => toResult(row, ctx.query.text));
  }
}
