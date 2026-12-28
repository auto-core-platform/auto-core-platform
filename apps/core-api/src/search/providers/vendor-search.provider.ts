import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../../permissions/permission-resolver.js';
import { vendorSearchOptions } from '../../vendor/vendor-search-access.js';
import {
  vendorMatchText,
  vendorSearchMatch,
  vendorSearchMatchWhere,
  vendorSearchSelect,
  type VendorSearchOptions,
  type VendorSearchRow,
} from '../../vendor/vendor-search.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectMatches,
  tierFilter,
  type MatchTier,
  type ScoredRow,
} from '../search-ranking.js';
import {
  anchorConditions,
  appendFuzzyMatches,
  fuzzyFlag,
  nameFuzzy,
} from '../fuzzy-match.js';
import type {
  ParsedSearchQuery,
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { joinParts } from './search-format.js';

const TEXT_KINDS = new Set(['number', 'plate', 'name']);
const ORDER_BY: Prisma.VendorOrderByWithRelationInput[] = [
  { name: 'asc' },
  { id: 'asc' },
];

const INACTIVE_LABEL = { de: 'Inaktiv', en: 'Inactive' } as const;

type VendorRow = VendorSearchRow & {
  id: string;
  is_active?: boolean;
  email: string | null;
  account_number: string | null;
};

function nameWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.VendorWhereInput {
  return { name: tierFilter(tier, query.text) };
}

/** Exact and prefix rank name, creditor number and e-mail; the contains tier searches every identifier. */
function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
  options: VendorSearchOptions,
): Prisma.VendorWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  if (query.kind === 'email') {
    return tier === 'contains' ? null : { email: tierFilter(tier, query.text) };
  }
  if (tier === 'contains') return vendorSearchMatchWhere(query.text, options);
  if (!TEXT_KINDS.has(query.kind)) return null;
  return {
    OR: [
      nameWhere(query, tier),
      { account_number: tierFilter(tier, query.text) },
      { email: tierFilter(tier, query.text) },
    ],
  };
}

function toResult(
  { row, score, fuzzy }: ScoredRow<VendorRow>,
  ctx: SearchContext,
  options: VendorSearchOptions,
): SearchResult {
  const match = vendorSearchMatch(row, ctx.query.text, options);
  return {
    type: 'vendor',
    id: row.id,
    title: row.name,
    ...(row.is_active === false && { inactive: true }),
    subtitle: joinParts([
      row.is_active === false ? INACTIVE_LABEL[ctx.lang] : null,
      match && vendorMatchText(match, ctx.lang),
      row.account_number,
      match?.field === 'phone' ? null : row.phone,
      row.email,
    ]),
    href: `/vendors/${row.id}`,
    score,
    ...fuzzyFlag({ fuzzy }),
  };
}

export class VendorSearchProvider implements SearchProvider {
  readonly type = 'vendor';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.vendor);

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions?: PermissionResolver,
    private readonly tenantContext?: TenantContextService,
  ) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const options = await vendorSearchOptions(
      this.tenantContext,
      this.permissions,
    );
    const [active, inactive] = await Promise.all([
      this.searchByState(ctx, options, true),
      this.searchByState(ctx, options, false),
    ]);
    // Deactivated vendors follow all active hits (AUT-3716) and keep at least one slot of the limit.
    const slots = Math.max(ctx.limit - active.length, 1);
    const last = inactive.slice(0, slots);
    return [...active.slice(0, ctx.limit - last.length), ...last].map((row) =>
      toResult(row, ctx, options),
    );
  }

  private async searchByState(
    ctx: SearchContext,
    options: VendorSearchOptions,
    isActive: boolean,
  ) {
    const select = { ...vendorSearchSelect(options), is_active: true };
    const state = { tenant_id: ctx.tenantId, is_active: isActive };
    const exact = await collectMatches<VendorRow, Prisma.VendorWhereInput>(
      ctx,
      (tier) => matchWhere(ctx.query, tier, options),
      (match) =>
        this.prisma.vendor.findMany({
          where: { ...match, ...state },
          select,
          orderBy: ORDER_BY,
          take: ctx.limit,
        }),
    );
    return appendFuzzyMatches<VendorRow>({
      limit: ctx.limit,
      exact,
      ...nameFuzzy(ctx.query, (row: VendorRow) => [row.name]),
      fetchCandidates: (anchors, take) =>
        this.prisma.vendor.findMany({
          where: {
            ...state,
            OR: anchorConditions<Prisma.VendorWhereInput>(['name'], anchors),
          },
          select,
          orderBy: ORDER_BY,
          take,
        }),
      fetchPhonetic: (codes, take) =>
        this.prisma.vendor.findMany({
          where: {
            ...state,
            AND: codes.map((code) => ({ phonetic_codes: { has: code } })),
          },
          select,
          orderBy: ORDER_BY,
          take,
        }),
    });
  }
}
