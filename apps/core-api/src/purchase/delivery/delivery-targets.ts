import { LocationType, type Prisma } from '@prisma/client';
import { pickDefaultBins } from '../../integrations/autoscan/storing/default-bins.js';
import type { DeliveryTargetsDto } from './purchase-delivery.dto.js';

export interface DeliveryScope {
  tenantId: string;
  siteId: string;
}

/**
 * Where each article goes, per warehouse of the site: its default bin, else the general bin `<code>-GEN` the
 * receipt books to. Loaded once for all lines.
 */
export async function loadDeliveryTargets(
  db: Prisma.TransactionClient,
  { tenantId, siteId }: DeliveryScope,
  catalogItemIds: string[],
): Promise<DeliveryTargetsDto> {
  const locations = await db.storageLocation.findMany({
    where: { tenant_id: tenantId, site_id: siteId, deletedAt: null },
    select: {
      id: true,
      parent_id: true,
      code: true,
      name: true,
      type: true,
      is_active: true,
    },
  });
  const rows = await db.catalogItemDefaultLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: catalogItemIds },
    },
    select: {
      catalog_item_id: true,
      warehouse_root_id: true,
      location_id: true,
    },
  });
  // Codes are unique among the live locations of a site.
  const usableBins = new Map(
    locations
      .filter((l) => l.type === LocationType.bin && l.is_active)
      .map((l) => [l.code, l.id]),
  );
  const warehouses = locations.filter((l) => l.type === LocationType.warehouse);
  const bins = warehouses.flatMap((warehouse) =>
    [...pickDefaultBins(rows, locations, warehouse.id)].flatMap(
      ([catalogItemId, bin]) => {
        const locationId = usableBins.get(bin.code);
        return locationId
          ? [
              {
                catalogItemId,
                warehouseId: warehouse.id,
                locationId,
                code: bin.code,
              },
            ]
          : [];
      },
    ),
  );
  return {
    warehouses: warehouses.map((w) => ({
      warehouseId: w.id,
      generalBinCode: `${w.code}-GEN`,
    })),
    bins,
  };
}
