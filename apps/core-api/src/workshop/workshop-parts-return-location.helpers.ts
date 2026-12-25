import { LocationType, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CatalogItemDefaultLocationService } from '../inventory/catalog-item-default-location.service.js';

type Db = Prisma.TransactionClient | PrismaService;

export type DefaultLocationsLookup = Pick<
  CatalogItemDefaultLocationService,
  'lookup' | 'resolveWarehouseRootId'
>;

export interface ResolvedBinSummary {
  id: string;
  code: string;
  name: string;
}

export async function findActiveSiteBin(
  db: Db,
  tenantId: string,
  siteId: string,
  locationId: string,
): Promise<ResolvedBinSummary | null> {
  return db.storageLocation.findFirst({
    where: {
      id: locationId,
      tenant_id: tenantId,
      site_id: siteId,
      deletedAt: null,
      is_active: true,
      type: LocationType.bin,
      site: { is_active: true },
    },
    select: { id: true, code: true, name: true },
  });
}

export async function resolveDefaultSiteBin(params: {
  db: Db;
  tenantId: string;
  siteId: string;
  catalogItemId: string | null;
  originLocationId: string | null;
  defaultLocations?: DefaultLocationsLookup;
}): Promise<ResolvedBinSummary | null> {
  const {
    db,
    tenantId,
    siteId,
    catalogItemId,
    originLocationId,
    defaultLocations,
  } = params;
  if (!defaultLocations || !catalogItemId) {
    return null;
  }
  const warehouseRootId = originLocationId
    ? await defaultLocations.resolveWarehouseRootId(
        db,
        tenantId,
        siteId,
        originLocationId,
      )
    : null;
  const defaultBinId = await defaultLocations.lookup(
    { tenantId, siteId, itemId: catalogItemId },
    warehouseRootId,
    db,
  );
  if (!defaultBinId) {
    return null;
  }
  return findActiveSiteBin(db, tenantId, siteId, defaultBinId);
}

export async function resolveStagedReturnPreview(params: {
  db: Db;
  tenantId: string;
  siteId: string;
  catalogItemId: string | null;
  originLocationId: string | null;
  defaultLocations?: DefaultLocationsLookup;
}): Promise<{
  originLocation: ResolvedBinSummary | null;
  defaultLocation: ResolvedBinSummary | null;
  resolvedLocation: ResolvedBinSummary | null;
  resolutionSource: 'origin' | 'default' | 'none';
}> {
  const {
    db,
    tenantId,
    siteId,
    catalogItemId,
    originLocationId,
    defaultLocations,
  } = params;
  const originLocation = originLocationId
    ? await findActiveSiteBin(db, tenantId, siteId, originLocationId)
    : null;
  const defaultLocation = await resolveDefaultSiteBin({
    db,
    tenantId,
    siteId,
    catalogItemId,
    originLocationId,
    defaultLocations,
  });
  if (originLocation) {
    return {
      originLocation,
      defaultLocation,
      resolvedLocation: originLocation,
      resolutionSource: 'origin',
    };
  }
  if (defaultLocation) {
    return {
      originLocation: null,
      defaultLocation,
      resolvedLocation: defaultLocation,
      resolutionSource: 'default',
    };
  }
  return {
    originLocation: null,
    defaultLocation: null,
    resolvedLocation: null,
    resolutionSource: 'none',
  };
}

type StagedReservationBin = {
  quantity_staged: Prisma.Decimal | number;
  location_id?: string | null;
  location?: ResolvedBinSummary | null;
};

/**
 * AUT-3125: replaces the origin location of each staged reservation with the bin the order cancel would use
 * (active origin bin, else the article's default bin), so the return dialog never pre-fills an unusable bin.
 */
export async function applyStagedReturnBins(params: {
  db: Db;
  tenantId: string;
  siteId: string;
  defaultLocations?: DefaultLocationsLookup;
  tasks?: {
    line_items?: {
      catalog_item_id: string | null;
      parts_reservations?: StagedReservationBin[];
    }[];
  }[];
}): Promise<void> {
  const { tasks, ...lookup } = params;
  const staged = (tasks ?? [])
    .flatMap((task) => task.line_items ?? [])
    .flatMap((line) =>
      (line.parts_reservations ?? [])
        .filter((reservation) => Number(reservation.quantity_staged) > 0)
        .map((reservation) => ({ line, reservation })),
    );
  for (const { line, reservation } of staged) {
    const { resolvedLocation } = await resolveStagedReturnPreview({
      ...lookup,
      catalogItemId: line.catalog_item_id,
      originLocationId: reservation.location_id ?? null,
    });
    reservation.location_id = resolvedLocation?.id ?? null;
    reservation.location = resolvedLocation;
  }
}
