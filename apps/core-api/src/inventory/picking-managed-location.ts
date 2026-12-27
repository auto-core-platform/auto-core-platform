import { UnprocessableEntityException } from '@nestjs/common';
import { LocationType, type Prisma } from '@prisma/client';

/**
 * Staging totes and transit locations are booked by picking, goods receipt and stock transfers only, which keep
 * the order or transfer in step. A manual move, receipt or correction would leave it behind (AUT-3136).
 */
const PICKING_MANAGED_LOCATION_TYPES: readonly LocationType[] = [
  LocationType.staging_tote,
  LocationType.in_transit,
];

function pickingManaged(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'STOCK_LOCATION_PICKING_MANAGED',
    message:
      'Staging totes and transit locations cannot be booked manually. Use picking.',
  });
}

/** For callers that already hold the types of the (tenant and site scoped) locations. */
export function assertNotPickingManaged(...types: LocationType[]): void {
  if (types.some((type) => PICKING_MANAGED_LOCATION_TYPES.includes(type))) {
    throw pickingManaged();
  }
}

/** A location outside the caller's tenant or sites is left to the caller's own "not found" check. */
export async function assertManualBookingLocation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  locationId: string,
  authorizedSiteIds: readonly string[],
): Promise<void> {
  const location = await tx.storageLocation.findFirst({
    where: {
      tenant_id: tenantId,
      id: locationId,
      site_id: { in: [...authorizedSiteIds] },
    },
    select: { type: true },
  });
  if (location) assertNotPickingManaged(location.type);
}
