import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { parseSourceBins } from '../stock-transfer/stock-transfer-source-bins.js';
import type { LocationScope } from './location-hierarchy.helpers.js';

export type BasicLocationForDeletion = {
  is_system: boolean;
  _count: {
    children: number;
    stocks: number;
  };
};

export type TransferLineForOutstandingCheck = {
  source_location_id: string | null;
  source_bins?: unknown;
  dest_location_id: string | null;
  approved_qty: Prisma.Decimal;
  shipped_qty: Prisma.Decimal;
  received_qty: Prisma.Decimal;
  returned_qty: Prisma.Decimal;
  missing_qty: Prisma.Decimal;
  lost_qty: Prisma.Decimal;
  returning_qty: Prisma.Decimal;
};

export function assertCanDeleteLocationBasic(
  location: BasicLocationForDeletion,
): void {
  if (location.is_system) {
    throw new ConflictException('System locations cannot be deleted');
  }
  if (location._count.children > 0) {
    throw new BadRequestException({
      code: 'LOCATION_HAS_CHILDREN',
      message: 'Cannot delete location with children. Delete children first.',
    });
  }
  if (location._count.stocks > 0) {
    throw new BadRequestException({
      code: 'LOCATION_HAS_STOCK',
      message: 'Cannot delete location containing stock.',
      stockCount: String(location._count.stocks),
    });
  }
}

export async function assertNoParkedDealerVehicles(
  tx: Prisma.TransactionClient,
  tenantId: string,
  locationId: string,
): Promise<void> {
  const parkedVehicles = await tx.vehicle.count({
    where: {
      tenant_id: tenantId,
      location_id: locationId,
      inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
      stock_status: { in: ['IN_STOCK', 'RESERVED', 'IN_PREP'] },
    },
  });
  if (parkedVehicles > 0) {
    throw new ConflictException(
      'Cannot delete or disable a lot with parked dealer vehicles. Move or sell the vehicles first.',
    );
  }
}

export function hasOutstandingTransferQty(
  lines: TransferLineForOutstandingCheck[],
  locationId: string,
): boolean {
  return lines.some((line) => {
    const outstanding = line.shipped_qty.minus(
      line.received_qty.plus(line.returned_qty).plus(line.lost_qty),
    );
    if (
      line.source_location_id === locationId ||
      parseSourceBins(line.source_bins).some(
        (share) => share.locationId === locationId,
      )
    ) {
      // Frozen future pick or remaining in-transit qty from this bin.
      if (line.approved_qty.gt(0) || outstanding.gt(0)) {
        return true;
      }
    }
    // AUT-3543: goods on the way back will not arrive in the destination bin.
    if (
      line.dest_location_id === locationId &&
      outstanding.gt(line.returning_qty.plus(line.missing_qty))
    ) {
      return true;
    }
    return false;
  });
}

export async function assertNoOutstandingStockTransfers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  locationId: string,
): Promise<void> {
  const openTransferLines = await tx.stockTransferLine.findMany({
    where: {
      tenant_id: tenantId,
      transfer: { status: { in: ['REQUESTED', 'APPROVED', 'SHIPPED'] } },
      OR: [
        { from_site_id: siteId, source_location_id: locationId },
        // AUT-3547: a further bin of a split line can still get a return.
        {
          from_site_id: siteId,
          source_bins: { array_contains: [{ locationId }] },
        },
        { to_site_id: siteId, dest_location_id: locationId },
      ],
    },
    select: {
      source_location_id: true,
      source_bins: true,
      dest_location_id: true,
      approved_qty: true,
      shipped_qty: true,
      received_qty: true,
      returned_qty: true,
      missing_qty: true,
      lost_qty: true,
      returning_qty: true,
    },
  });

  if (hasOutstandingTransferQty(openTransferLines, locationId)) {
    throw new ConflictException(
      'Cannot delete or disable a location referenced by a stock transfer with outstanding quantity.',
    );
  }
}

export async function lockActiveSiteForLocationWrites(
  tx: Prisma.TransactionClient,
  scope: LocationScope,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- ADR-0021/0022 site-row lock serializes location deactivation with transfer writes.
  await tx.$queryRaw`
    SELECT id
    FROM "sites"
    WHERE tenant_id = ${scope.tenantId}
      AND id = ${scope.siteId}
    ORDER BY id
    FOR UPDATE
  `;
}

export async function softDeleteStorageLocation<
  TInclude extends Prisma.StorageLocationInclude,
>(
  tx: Prisma.TransactionClient,
  id: string,
  scope: LocationScope,
  include: TInclude,
): Promise<Prisma.StorageLocationGetPayload<{ include: TInclude }>> {
  const location = await tx.storageLocation.findFirst({
    where: {
      id,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      deletedAt: null,
    },
    include: { _count: { select: { children: true, stocks: true } } },
  });
  if (!location) {
    throw new NotFoundException('Location not found');
  }

  assertCanDeleteLocationBasic(location);
  await assertNoParkedDealerVehicles(tx, scope.tenantId, id);
  await assertNoOutstandingStockTransfers(tx, scope.tenantId, scope.siteId, id);

  await tx.storageLocation.updateMany({
    where: {
      id,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      deletedAt: null,
    },
    data: { deletedAt: new Date() },
  });

  const updated = await tx.storageLocation.findFirst({
    where: { id, tenant_id: scope.tenantId, site_id: scope.siteId },
    include,
  });
  if (!updated) {
    throw new NotFoundException('Location not found');
  }
  return updated;
}
