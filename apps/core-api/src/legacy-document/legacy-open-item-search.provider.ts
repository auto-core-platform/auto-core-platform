import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../search/provider-read-roles.js';
import {
  LegacyDocumentType,
  MigrationRunStatus,
  type Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  collectRanked,
  tierFilter,
  type MatchTier,
  type ScoredRow,
} from '../search/search-ranking.js';
import type {
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search/search.types.js';
import { customerLabel, joinParts } from '../search/providers/search-format.js';

const SELECT = {
  id: true,
  doc_no: true,
  currency: true,
  remaining_amount: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
} as const;
const ORDER_BY: Prisma.LegacyDocumentOrderByWithRelationInput[] = [
  { doc_date: 'desc' },
  { id: 'asc' },
];
/** Identifiers are never fuzzy or substring matched. */
const TIERS: readonly MatchTier[] = ['exact', 'prefix'];
const IDENTIFIER_KINDS = new Set(['number', 'plate', 'name']);

type LegacyOpenItemRow = {
  id: string;
  doc_no: string;
  currency: string;
  remaining_amount: {
    toFixed(digits: number): string;
    isZero(): boolean;
  } | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

function toResult({ row, score }: ScoredRow<LegacyOpenItemRow>): SearchResult {
  return {
    type: 'legacy_open_item',
    id: row.id,
    title: row.doc_no,
    subtitle: joinParts([
      row.customer ? customerLabel(row.customer) : null,
      row.remaining_amount
        ? `${row.remaining_amount.toFixed(2)} ${row.currency}`
        : null,
    ]),
    // The list hides settled items (remaining 0.00) unless the switch is on.
    href: `/finance/legacy-open-items?search=${encodeURIComponent(row.doc_no)}${
      row.remaining_amount?.isZero() ? '&settled=true' : ''
    }`,
    score,
  };
}

/** Lives next to the open item list, because the search folder must not read legacy documents. Matches `doc_no` of the current snapshot (applied run, not superseded) like the open item list does. */
export class LegacyOpenItemSearchProvider implements SearchProvider {
  readonly type = 'legacy_open_item';
  // Roles holding legacy_open_item.read (LegacyOpenItemController.list).
  readonly allowedRoles = listReadRoles(
    SEARCH_READ_OPERATIONS.legacy_open_item,
  );

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    if (!IDENTIFIER_KINDS.has(ctx.query.kind)) return [];
    const rows = await collectRanked<LegacyOpenItemRow>(
      ctx.limit,
      (tier) =>
        this.prisma.legacyDocument.findMany({
          where: {
            tenant_id: ctx.tenantId,
            doc_type: LegacyDocumentType.OPEN_ITEM,
            superseded_by_run_id: null,
            migration_run: { status: MigrationRunStatus.APPLIED },
            doc_no: tierFilter(tier, ctx.query.text),
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        }),
      TIERS,
    );
    return rows.map(toResult);
  }
}
