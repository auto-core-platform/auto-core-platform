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
  firebaseUid: string | undefined;
  itemId: string;
}

/**
 * Sellable stock of one item at the user's OTHER member sites (active membership, active site).
 * Staging totes and in-transit locations are excluded; only sites with stock above zero are returned.
 * Display only: it never feeds the availability of the active site.
 */
export async function findStockAtOtherMemberSites(
  prisma: PrismaService,
  atpService: AtpService,
  scope: OtherSitesScope,
): Promise<OtherSiteStock[]> {
  if (!scope.firebaseUid) return [];
  const memberships = await prisma.siteMembership.findMany({
    where: {
      tenant_id: scope.tenantId,
      is_active: true,
      site_id: { not: scope.activeSiteId },
      site: { is_active: true },
      tenantMember: { is_active: true },
      user: { firebaseUid: scope.firebaseUid },
    },
    select: { site: { select: { id: true, code: true, name: true } } },
    orderBy: { site: { code: 'asc' } },
  });
  if (memberships.length === 0) return [];

  const stocks = await prisma.inventoryStock.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: scope.itemId,
      site_id: { in: memberships.map((entry) => entry.site.id) },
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
  for (const { site } of memberships) {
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
