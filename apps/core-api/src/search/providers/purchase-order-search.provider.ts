import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
} from '../provider-read-roles.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  searchPurchaseOrders,
  type PurchaseOrderSearchHit,
} from '../../purchase/purchase-order-search.js';
import { fuzzyFlag } from '../fuzzy-match.js';
import type {
  SearchContext,
  SearchProvider,
  SearchResult,
} from '../search.types.js';
import { joinParts } from './search-format.js';

function toResult(hit: PurchaseOrderSearchHit): SearchResult {
  return {
    type: 'purchase_order',
    id: hit.id,
    title: hit.orderNumber,
    subtitle: joinParts([hit.vendorName, hit.match]),
    href: `/purchase-orders/${hit.id}`,
    score: hit.score,
    ...fuzzyFlag(hit),
    ...(hit.siteId ? { siteId: hit.siteId } : {}),
  };
}

export class PurchaseOrderSearchProvider implements SearchProvider {
  readonly type = 'purchase_order';
  readonly allowedRoles = listReadRoles(SEARCH_READ_OPERATIONS.purchase_order);

  constructor(private readonly prisma: PrismaService) {}

  async search(ctx: SearchContext): Promise<SearchResult[]> {
    const { kind, text } = ctx.query;
    if (kind === 'email') return [];
    const { siteIds, activeSiteId } = await ctx.getSiteScope();
    if (kind === 'uuid') return this.byId(ctx.tenantId, siteIds, text);
    const hits = await searchPurchaseOrders(
      this.prisma,
      { tenantId: ctx.tenantId, siteIds },
      text,
    );
    const rank = (hit: PurchaseOrderSearchHit) =>
      (hit.siteId === activeSiteId ? 10 : 0) + hit.score;
    return hits
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, ctx.limit)
      .map(toResult);
  }

  private async byId(
    tenantId: string,
    siteIds: string[],
    id: string,
  ): Promise<SearchResult[]> {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: {
        id: id.toLowerCase(),
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: {
        id: true,
        order_number: true,
        site_id: true,
        vendor: { select: { name: true } },
      },
      take: 1,
    });
    return rows.map((row) =>
      toResult({
        id: row.id,
        orderNumber: row.order_number,
        siteId: row.site_id,
        vendorName: row.vendor.name,
        score: 1,
        fuzzy: false,
        match: null,
      }),
    );
  }
}
