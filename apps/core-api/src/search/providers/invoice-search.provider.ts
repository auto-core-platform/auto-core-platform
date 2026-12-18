import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  collectSiteRanked,
  documentPrefixFilter,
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

const SELECT = {
  id: true,
  invoice_number: true,
  draft_number: true,
  site_id: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  vehicle: { select: { plate: true } },
  workshop_order: { select: { vehicle: { select: { plate: true } } } },
} as const;
const ORDER_BY: Prisma.InvoiceOrderByWithRelationInput[] = [
  { date: 'desc' },
  { id: 'asc' },
];

type InvoiceRow = {
  id: string;
  invoice_number: string | null;
  draft_number: string;
  site_id: string | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  };
  vehicle: { plate: string | null } | null;
  workshop_order: { vehicle: { plate: string | null } } | null;
};

/** Digits with optional letters/dashes: a full or partial document number such as 2026-0012 or RE-D-13. */
const NUMBER_FRAGMENT_RE = /^[\w-]+$/;

function matchWhere(
  tenantId: string,
  query: ParsedSearchQuery,
  tier: MatchTier,
): Prisma.InvoiceWhereInput | null {
  const or: Prisma.InvoiceWhereInput[] = [];
  if (query.kind === 'uuid') or.push({ id: query.text.toLowerCase() });
  if (NUMBER_FRAGMENT_RE.test(query.text) && /\d/.test(query.text)) {
    or.push({ invoice_number: tierFilter(tier, query.text) });
    or.push({ draft_number: tierFilter(tier, query.text) });
  }
  const prefix = documentPrefixFilter(query.documentPrefix);
  if (prefix) {
    or.push({ invoice_number: prefix });
    or.push({ draft_number: prefix });
  }
  const vehicle = vehicleMatchWhere(query, tier);
  if (vehicle) {
    or.push({ vehicle: { ...vehicle, tenant_id: tenantId } });
    or.push({
      workshop_order: {
        tenant_id: tenantId,
        vehicle: { ...vehicle, tenant_id: tenantId },
      },
    });
  }
  const customer = customerMatchWhere(query, tier, false);
  if (customer) or.push({ customer: { ...customer, tenant_id: tenantId } });
  return or.length > 0 ? { OR: or } : null;
}

function toResult({ row, score }: ScoredRow<InvoiceRow>): SearchResult {
  return {
    type: 'invoice',
    id: row.id,
    title: row.invoice_number ?? row.draft_number,
    subtitle: joinParts([
      customerLabel(row.customer),
      row.vehicle?.plate ?? row.workshop_order?.vehicle.plate,
    ]),
    href: `/sales/invoices/${row.id}`,
    score,
    ...(row.site_id ? { siteId: row.site_id } : {}),
  };
}

/** Issued invoices (by invoice number) and drafts (by draft number such as RE-D-13). */
export class InvoiceSearchProvider implements SearchProvider {
  readonly type = 'invoice';
  readonly allowedRoles = ['OWNER', 'ADMIN', 'SALES', 'DEMO'] as const;

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const rows = await collectSiteRanked<InvoiceRow>(
      ctx.limit,
      await ctx.getSiteScope(),
      async (tier, siteIds) => {
        const match = matchWhere(ctx.tenantId, ctx.query, tier);
        if (!match) return [];
        return this.prisma.invoice.findMany({
          where: {
            AND: [match],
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
