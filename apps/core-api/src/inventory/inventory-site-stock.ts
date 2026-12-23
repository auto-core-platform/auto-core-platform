import { LocationType, type Prisma } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AtpService } from './atp.service.js';

export const MAX_SITE_STOCK_ITEMS = 50;

export interface SiteItemStock {
  catalog_item_id: string;
  quantity_available: number;
}

/** Stock rows that count as sellable at one site: staging totes and in-transit locations are excluded. */
export function sellableSiteStockWhere(scope: {
  tenantId: string;
  siteId: string;
  itemIds: string[];
}): Prisma.InventoryStockWhereInput {
  return {
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
    catalog_item_id: { in: scope.itemIds },
    location: {
      type: {
        notIn: [
          LocationType.staging_tote,
          LocationType.in_transit,
          LocationType.blocked,
        ],
      },
    },
  };
}

/**
 * Sellable stock per requested item at ONE site of the tenant (staging totes and in-transit excluded).
 * Every requested item is returned, with 0 when the site holds none. Display only.
 * AUT-2748: access is the role gate of the route (`stock.read`, PermissionGuard). The site check below is tenant-only
 * on purpose, not site membership: a transfer reads the source site's stock, which the member does not belong to.
 */
export async function findStockAtSite(
  prisma: PrismaService,
  atpService: AtpService,
  scope: { tenantId: string; siteId: string; itemIds: string[] },
): Promise<SiteItemStock[]> {
  const site = await prisma.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId, is_active: true },
    select: { id: true },
  });
  if (!site) throw new NotFoundException('Site not found');
  if (scope.itemIds.length === 0) return [];

  const stocks = await prisma.inventoryStock.findMany({
    where: { ...sellableSiteStockWhere(scope), site_id: scope.siteId },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });

  return scope.itemIds.map((itemId) => ({
    catalog_item_id: itemId,
    quantity_available: atpService
      .sumAtp(
        stocks
          .filter((stock) => stock.catalog_item_id === itemId)
          .map((stock) => ({
            id: stock.id,
            locationId: stock.location_id,
            quantity_on_hand: stock.quantity_on_hand,
            quantity_reserved: stock.quantity_reserved,
          })),
        { operation: 'inventory_site_stock', tenantId: scope.tenantId },
      )
      .quantityAvailable.toNumber(),
  }));
}
