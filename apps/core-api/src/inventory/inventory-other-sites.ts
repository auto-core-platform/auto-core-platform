import { LocationType, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AtpService } from './atp.service.js';

export interface OtherSiteStock {
  site_id: string;
  site_code: string;
  site_name: string;
  quantity_available: number;
}

interface OtherSitesScope {
  tenantId: string;
  activeSiteId: string;
  itemId: string;
}

/**
 * Sellable stock of one item at the OTHER active sites of the active site's company (legal entity).
 * Staging totes, in-transit and blocked locations are excluded; only sites with stock above zero are returned.
 * Only the sum per site leaves this function: no bins, no prices. It never feeds the availability of the active site.
 * AUT-3563: access is the role gate of the route (`stock.read`), not site membership, so the figure matches the
 * transfer dialog (`findStockAtSite`). Another company is left out because a transfer cannot cross it.
 */
export async function findStockAtOtherCompanySites(
  prisma: PrismaService,
  atpService: AtpService,
  scope: OtherSitesScope,
): Promise<OtherSiteStock[]> {
  const sites = await prisma.site.findMany({
    where: {
      tenant_id: scope.tenantId,
      is_active: true,
      id: { not: scope.activeSiteId },
      legal_entity: { sites: { some: { id: scope.activeSiteId } } },
    },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
  });
  if (sites.length === 0) return [];

  const stocks = await prisma.inventoryStock.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: scope.itemId,
      site_id: { in: sites.map((site) => site.id) },
      location: {
        type: {
          notIn: [
            LocationType.staging_tote,
            LocationType.in_transit,
            LocationType.blocked,
          ],
        },
      },
    },
    select: {
      id: true,
      site_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });

  const result: OtherSiteStock[] = [];
  for (const site of sites) {
    const available = availableAtSite(
      atpService,
      scope.tenantId,
      stocks.filter((stock) => stock.site_id === site.id),
    );
    if (available > 0) {
      result.push({
        site_id: site.id,
        site_code: site.code,
        site_name: site.name,
        quantity_available: available,
      });
    }
  }
  return result;
}

function availableAtSite(
  atpService: AtpService,
  tenantId: string,
  stocks: {
    id: string;
    location_id: string;
    quantity_on_hand: Prisma.Decimal;
    quantity_reserved: Prisma.Decimal;
  }[],
): number {
  return atpService
    .sumAtp(
      stocks.map((stock) => ({
        id: stock.id,
        locationId: stock.location_id,
        quantity_on_hand: stock.quantity_on_hand,
        quantity_reserved: stock.quantity_reserved,
      })),
      { operation: 'inventory_other_sites', tenantId },
    )
    .quantityAvailable.toNumber();
}
