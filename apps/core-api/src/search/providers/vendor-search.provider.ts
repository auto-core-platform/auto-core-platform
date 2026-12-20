import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { Prisma } from '@prisma/client';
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
// Matches the vendor list search: part of the e-mail (domain) is found from 4 chars.
const EMAIL_CONTAINS_MIN_LENGTH = 4;
const SELECT = {
  id: true,
  name: true,
  email: true,
  account_number: true,
  phone: true,
} as const;
const ORDER_BY: Prisma.VendorOrderByWithRelationInput[] = [
  { name: 'asc' },
  { id: 'asc' },
];

type VendorRow = {
  id: string;
  name: string;
  email: string | null;
  account_number: string | null;
  phone?: string | null;
};

function nameWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.VendorWhereInput {
  return tier === 'contains'
    ? { AND: query.terms.map((term) => ({ name: tierFilter(tier, term) })) }
    : { name: tierFilter(tier, query.text) };
}

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.VendorWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  if (query.kind === 'email') {
    return tier === 'contains' ? null : { email: tierFilter(tier, query.text) };
  }
  if (!TEXT_KINDS.has(query.kind)) return null;
  const or: Prisma.VendorWhereInput[] = [
    nameWhere(query, tier),
    { account_number: tierFilter(tier, query.text) },
  ];
  if (tier !== 'contains' || query.text.length >= EMAIL_CONTAINS_MIN_LENGTH) {
    or.push({ email: tierFilter(tier, query.text) });
  }
  return { OR: or };
}

function toResult({ row, score, fuzzy }: ScoredRow<VendorRow>): SearchResult {
  return {
    type: 'vendor',
    id: row.id,
    title: row.name,
    subtitle: joinParts([row.account_number, row.phone, row.email]),
    href: `/vendors/${row.id}`,
    score,
    ...fuzzyFlag({ fuzzy }),
  };
}

export class VendorSearchProvider implements SearchProvider {
  readonly type = 'vendor';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.vendor);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const exact = await collectMatches<VendorRow, Prisma.VendorWhereInput>(
      ctx,
      (tier) => matchWhere(ctx.query, tier),
      (match) =>
        this.prisma.vendor.findMany({
          where: { ...match, tenant_id: ctx.tenantId, is_active: true },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        }),
    );
    const rows = await appendFuzzyMatches<VendorRow>({
      limit: ctx.limit,
      exact,
      ...nameFuzzy(ctx.query, (row: VendorRow) => [row.name]),
      fetchCandidates: (anchors, take) =>
        this.prisma.vendor.findMany({
          where: {
            tenant_id: ctx.tenantId,
            is_active: true,
            OR: anchorConditions<Prisma.VendorWhereInput>(['name'], anchors),
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take,
        }),
      fetchPhonetic: (codes, take) =>
        this.prisma.vendor.findMany({
          where: {
            tenant_id: ctx.tenantId,
            is_active: true,
            AND: codes.map((code) => ({ phonetic_codes: { has: code } })),
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take,
        }),
    });
    return rows.map(toResult);
  }
}
