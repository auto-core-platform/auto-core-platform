import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import { WorkshopBookingRequestStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectSiteRanked,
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
import { formatViennaDateTime } from '../../common/i18n/vienna-date-time.js';
import { joinParts } from './search-format.js';

const SELECT = {
  id: true,
  site_id: true,
  customer_name: true,
  plate: true,
  scheduled_start_at: true,
} as const;
const ORDER_BY: Prisma.WorkshopBookingRequestOrderByWithRelationInput[] = [
  { scheduled_start_at: 'asc' },
  { id: 'asc' },
];

type BookingRequestRow = {
  id: string;
  site_id: string;
  customer_name: string;
  plate: string;
  scheduled_start_at: Date | null;
};

/** Phone as typed and without separators, because the request stores the number as the customer entered it. */
function phoneWhere(
  tier: MatchTier,
  text: string,
): Prisma.WorkshopBookingRequestWhereInput {
  const compact = text.replace(/[\s/().-]/g, '');
  const variants = compact === text ? [text] : [text, compact];
  return { OR: variants.map((value) => ({ phone: tierFilter(tier, value) })) };
}

/** Exact and prefix on the normalised plate; no contains (same rule as the vehicle search). */
function plateWhere(
  plate: string,
  tier: MatchTier,
): Prisma.WorkshopBookingRequestWhereInput | null {
  if (tier === 'contains') return null;
  return {
    plate_normalized:
      tier === 'exact' ? { equals: plate } : { startsWith: plate },
  };
}

/** Every word of the input must be part of the customer name. */
function nameWhere(
  terms: string[],
  tier: MatchTier,
): Prisma.WorkshopBookingRequestWhereInput {
  return {
    AND: terms.map((term) => ({ customer_name: tierFilter(tier, term) })),
  };
}

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.WorkshopBookingRequestWhereInput | null {
  if (query.kind === 'uuid') return { id: query.text.toLowerCase() };
  if (query.kind === 'phone') return phoneWhere(tier, query.text);
  if (query.kind === 'email') {
    // Exact and prefix on the normalised address, like the customer search.
    return tier === 'contains'
      ? null
      : { email_normalized: tierFilter(tier, query.text) };
  }
  const plate = query.plate ? plateWhere(query.plate, tier) : null;
  const named = query.kind === 'name' || query.kind === 'plate';
  const or = [plate, named ? nameWhere(query.terms, tier) : null].filter(
    (where) => where !== null,
  );
  return or.length > 0 ? { OR: or } : null;
}

function toResult(
  { row, score }: ScoredRow<BookingRequestRow>,
  lang: 'de' | 'en',
): SearchResult {
  return {
    type: 'booking_request',
    id: row.id,
    title: row.customer_name,
    subtitle: joinParts([
      row.plate,
      row.scheduled_start_at
        ? formatViennaDateTime(new Date(row.scheduled_start_at), lang)
        : null,
    ]),
    href: `/workshop/booking-requests?q=${encodeURIComponent(row.plate)}`,
    score,
    siteId: row.site_id,
  };
}

/**
 * Open online booking requests (held, hold not expired) of the active site, found by name, plate, email or phone.
 * Roles mirror `online_booking.request.read`; the tenant flag `online_booking` must be on.
 */
export class BookingRequestSearchProvider implements SearchProvider {
  readonly type = 'booking_request';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.booking_request);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const now = new Date();
    // The page lists the active site only, so a hit of another site would open an empty list.
    const { activeSiteId, siteIds } = await ctx.getSiteScope();
    const rows = await collectSiteRanked<BookingRequestRow>(
      ctx.limit,
      {
        activeSiteId,
        siteIds: siteIds.filter((id) => id === activeSiteId),
      },
      async (tier, siteIds) => {
        const match = matchWhere(ctx.query, tier);
        if (!match) return [];
        return this.prisma.workshopBookingRequest.findMany({
          where: {
            AND: [match],
            tenant_id: ctx.tenantId,
            site_id: { in: siteIds },
            status: WorkshopBookingRequestStatus.HELD,
            hold_expires_at: { gt: now },
            tenant: { online_booking_enabled: true },
          },
          select: SELECT,
          orderBy: ORDER_BY,
          take: ctx.limit,
        });
      },
      tiersFor(ctx.query),
    );
    return rows.map((scored) => toResult(scored, ctx.lang));
  }
}
