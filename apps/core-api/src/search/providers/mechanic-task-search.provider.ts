import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { QUEUE_ORDER_STATUSES } from '../../mechanic/mechanic-queue.mapper.js';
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
import { joinParts } from './search-format.js';
import { vehicleMatchWhere } from './vehicle-match.js';

const SELECT = {
  id: true,
  title: true,
  workshop_order: {
    select: {
      order_number: true,
      site_id: true,
      vehicle: { select: { make: true, model: true, plate: true } },
    },
  },
} as const;
const ORDER_BY: Prisma.WorkshopTaskOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'asc' },
];

type MechanicTaskRow = {
  id: string;
  title: string;
  workshop_order: {
    order_number: string;
    site_id: string | null;
    vehicle: { make: string; model: string; plate: string | null };
  };
};

function matchWhere(
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.WorkshopTaskWhereInput | null {
  const or: Prisma.WorkshopTaskWhereInput[] = [];
  if (query.kind === 'uuid') or.push({ id: query.text.toLowerCase() });
  or.push({ title: tierFilter(tier, query.text) });
  for (const filter of documentNumberFilters(tier, query)) {
    or.push({ workshop_order: { order_number: filter } });
  }
  const prefix = documentPrefixFilter(query.documentPrefix);
  if (prefix) or.push({ workshop_order: { order_number: prefix } });
  const vehicle = vehicleMatchWhere(query, tier);
  if (vehicle) or.push({ workshop_order: { vehicle } });
  return { OR: or };
}

/** Same identity predicate as MechanicIdentityService: the active MECHANIC employee linked to the signed-in user. */
function mechanicWhere(
  tenantId: string,
  user: NonNullable<SearchContext['authUser']>,
): Prisma.EmployeeWhereInput {
  return {
    tenant_id: tenantId,
    is_active: true,
    role: 'MECHANIC',
    user: { OR: [{ firebaseUid: user.userId }, { email: user.email }] },
  };
}

function toResult({ row, score }: ScoredRow<MechanicTaskRow>): SearchResult {
  const { workshop_order: order } = row;
  const vehicle = `${order.vehicle.make} ${order.vehicle.model}`.trim();
  return {
    type: 'mechanic_task',
    id: row.id,
    title: row.title,
    subtitle: joinParts([order.order_number, vehicle, order.vehicle.plate]),
    href: `/mechanic/tasks/${row.id}`,
    score,
    ...(order.site_id ? { siteId: order.site_id } : {}),
  };
}

/**
 * Open tasks assigned to the signed-in mechanic (task override, else order assignment: ADR-0014 §2.2).
 * The only type TECH receives: every other record opens a page the mechanic cannot use.
 */
export class MechanicTaskSearchProvider implements SearchProvider {
  readonly type = 'mechanic_task';
  readonly allowedRoles = ['TECH'] as const;

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    if (!ctx.authUser) return [];
    const mechanic = mechanicWhere(ctx.tenantId, ctx.authUser);
    const rows = await collectSiteRanked<MechanicTaskRow>(
      ctx.limit,
      await ctx.getSiteScope(),
      async (tier, siteIds) => {
        const match = matchWhere(ctx.query, tier);
        if (!match) return [];
        return this.prisma.workshopTask.findMany({
          where: {
            AND: [
              match,
              {
                OR: [
                  { mechanic },
                  { mechanic_id: null, workshop_order: { mechanic } },
                ],
              },
            ],
            tenant_id: ctx.tenantId,
            status: { not: WorkshopTaskStatus.DONE },
            workshop_order: {
              status: { in: QUEUE_ORDER_STATUSES },
              site_id: { in: siteIds },
            },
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
