import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { findReceivedStockPurchaseIdForActiveSite } from '../../vehicle/equipment/vehicle-equipment-stock-cycle.js';
import { syncVehicleListingContentHashWhenStockCycleExists } from '../../vehicle/listing/vehicle-listing-hash-sync.js';

/*
 * One rule for gallery and listing: the first photo is the cover. The first
 * gallery photo is therefore also the first photo of the current listing.
 */

type VehicleScope = { tenantId: string; vehicleId: string };
type ListingScope = VehicleScope & { siteId: string };

export function moveToFront(ids: string[], firstId: string): string[] {
  return [firstId, ...ids.filter((id) => id !== firstId)];
}

/** Stores the gallery order; the first photo becomes the only cover. */
export async function writeGalleryOrder(
  tx: Prisma.TransactionClient,
  { tenantId, vehicleId }: VehicleScope,
  orderedIds: string[],
): Promise<void> {
  // The database allows one cover per vehicle: clear it before setting the new one.
  await tx.vehicleMedia.updateMany({
    where: { tenant_id: tenantId, vehicle_id: vehicleId, is_cover: true },
    data: { is_cover: false },
  });
  for (const [index, id] of orderedIds.entries()) {
    const updated = await tx.vehicleMedia.updateMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, id },
      data: { sort_order: index, is_cover: index === 0 },
    });
    if (updated.count !== 1) {
      throw new BadRequestException({
        code: 'VEHICLE_PHOTO_ORDER_FOREIGN',
        message:
          'mediaIds contains a photo that does not belong to this vehicle.',
      });
    }
  }
}

export async function readGalleryIds(
  tx: Prisma.TransactionClient,
  { tenantId, vehicleId }: VehicleScope,
): Promise<string[]> {
  const rows = await tx.vehicleMedia.findMany({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: { sort_order: 'asc' },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/** The listing of the current stock cycle, with its photo ids in listing order. */
export async function findCurrentListingPhotos(
  tx: Prisma.TransactionClient,
  { tenantId, vehicleId, siteId }: ListingScope,
): Promise<{ listingId: string; photoIds: string[] } | null> {
  const stockPurchaseId = await findReceivedStockPurchaseIdForActiveSite(
    tx,
    tenantId,
    vehicleId,
    siteId,
  );
  if (!stockPurchaseId) return null;
  const listing = await tx.vehicleListing.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      stock_purchase_id: stockPurchaseId,
      site_id: siteId,
    },
    select: {
      id: true,
      photos: { select: { media_id: true }, orderBy: { sort_order: 'asc' } },
    },
  });
  if (!listing) return null;
  return {
    listingId: listing.id,
    photoIds: listing.photos.map((row) => row.media_id),
  };
}

/**
 * Sorts the listing photos like the gallery. A new first photo joins the
 * listing, because it is the cover. A listing without photos stays empty.
 */
export async function followGalleryInListing(
  tx: Prisma.TransactionClient,
  scope: ListingScope,
  galleryIds: string[],
): Promise<void> {
  const listing = await findCurrentListingPhotos(tx, scope);
  if (!listing || listing.photoIds.length === 0) return;
  const listed = new Set([...listing.photoIds, galleryIds[0]]);
  const next = galleryIds.filter((id) => listed.has(id));
  if (next.join() === listing.photoIds.join()) return;

  await tx.vehicleListingPhoto.deleteMany({
    where: { tenant_id: scope.tenantId, listing_id: listing.listingId },
  });
  await tx.vehicleListingPhoto.createMany({
    data: next.map((mediaId, index) => ({
      tenant_id: scope.tenantId,
      listing_id: listing.listingId,
      media_id: mediaId,
      sort_order: index,
    })),
  });
  await syncVehicleListingContentHashWhenStockCycleExists(tx, scope);
}

/**
 * After the listing selection or order changed: its first photo becomes the
 * cover, and the listed photos lead the gallery in listing order. Autosaves
 * resend an unchanged selection, which must not move the cover.
 */
export async function followListingInGallery(
  tx: Prisma.TransactionClient,
  scope: VehicleScope,
  { previous, next }: { previous: string[]; next: string[] | undefined },
): Promise<void> {
  if (!next?.length || next.join() === previous.join()) return;
  const listed = new Set(next);
  const others = (await readGalleryIds(tx, scope)).filter(
    (id) => !listed.has(id),
  );
  await writeGalleryOrder(tx, scope, [...next, ...others]);
}
