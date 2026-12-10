import type { Prisma, VehicleNoticeType } from '@prisma/client';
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
import { joinParts } from './search-format.js';

const SELECT = {
  external_ref: true,
  type: true,
  title: true,
} as const;
const ORDER_BY: Prisma.VehicleNoticeOrderByWithRelationInput[] = [
  { external_ref: 'asc' },
  { id: 'asc' },
];
const CAMPAIGN_TYPES: VehicleNoticeType[] = ['CAMPAIGN', 'RECALL'];

type NoticeRow = {
  external_ref: string | null;
  type: VehicleNoticeType;
  title: string;
};
type CodeRow = { id: string } & NoticeRow;

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.VehicleNoticeWhereInput | null {
  if (query.kind === 'uuid') return null;
  return { external_ref: tierFilter(tier, query.text) };
}

/** Subtitle is `TYPE · Title`; the web localizes the leading type value. */
function toResult({ row, score }: ScoredRow<CodeRow>): SearchResult {
  return {
    type: 'vehicle_notice',
    id: row.id,
    title: row.id,
    subtitle: joinParts([row.type, row.title]),
    href: `/vehicles/open-campaigns?code=${encodeURIComponent(row.id)}`,
    score,
  };
}

/** Open campaign and recall codes (one hit per code), for the roles that may plan open campaigns. */
export class VehicleNoticeSearchProvider implements SearchProvider {
  readonly type = 'vehicle_notice';
  readonly allowedRoles = ['OWNER', 'ADMIN', 'SALES', 'DEMO'] as const;

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const rows = await collectMatches<CodeRow, Prisma.VehicleNoticeWhereInput>(
      ctx,
      (tier) => matchWhere(ctx.query, tier),
      async (match) => {
        // A code has one notice per vehicle, so one code can fill a whole `take: limit` window. Fill the window with
        // distinct codes instead: re-query with the codes seen so far excluded (at most `limit` bounded queries).
        const filter = match.external_ref as Prisma.StringFilter;
        const found = new Map<string, CodeRow>();
        while (found.size < ctx.limit) {
          const notices: NoticeRow[] = await this.prisma.vehicleNotice.findMany(
            {
              where: {
                ...match,
                external_ref: found.size
                  ? { ...filter, notIn: [...found.keys()] }
                  : filter,
                tenant_id: ctx.tenantId,
                status: 'OPEN',
                type: { in: CAMPAIGN_TYPES },
              },
              select: SELECT,
              orderBy: ORDER_BY,
              take: ctx.limit,
            },
          );
          const before = found.size;
          for (const notice of notices) {
            const code = notice.external_ref;
            if (code && !found.has(code))
              found.set(code, { ...notice, id: code });
          }
          if (notices.length < ctx.limit || found.size === before) break;
        }
        return [...found.values()].slice(0, ctx.limit);
      },
    );
    return rows.map(toResult);
  }
}
