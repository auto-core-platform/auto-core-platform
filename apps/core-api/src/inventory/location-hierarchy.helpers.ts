import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

export type LocationScope = {
  tenantId: string;
  siteId: string;
};

export async function resolveLocationScope(
  tenantContext: { getTenantId(): Promise<string> },
  siteContext: { getSiteId(): Promise<string> },
): Promise<LocationScope> {
  const [tenantId, siteId] = await Promise.all([
    tenantContext.getTenantId(),
    siteContext.getSiteId(),
  ]);
  return { tenantId, siteId };
}

const ALLOWED_PARENT_TYPES: Readonly<
  Record<LocationType, readonly LocationType[]>
> = {
  [LocationType.warehouse]: [],
  [LocationType.aisle]: [LocationType.warehouse],
  [LocationType.shelf]: [LocationType.aisle, LocationType.warehouse],
  [LocationType.bin]: [
    LocationType.shelf,
    LocationType.aisle,
    LocationType.warehouse,
  ],
  [LocationType.customer_storage]: [LocationType.warehouse],
  [LocationType.staging_tote]: [LocationType.warehouse],
  [LocationType.vehicle_lot]: [LocationType.warehouse],
  [LocationType.in_transit]: [],
  [LocationType.blocked]: [],
};

/** Stock can only leave an inactive or deleted bin, never enter it. */
export function locationInactive(): ConflictException {
  return new ConflictException({
    code: 'LOCATION_INACTIVE',
    message: 'Lagerort ist deaktiviert oder gelöscht. Einbuchen nicht möglich.',
  });
}

/** Whether a location of `childType` may sit directly under a `parentType` location. */
export function isAllowedParentType(
  childType: LocationType,
  parentType: LocationType,
): boolean {
  return ALLOWED_PARENT_TYPES[childType].includes(parentType);
}

export async function validateLocationHierarchy(
  prisma: PrismaService | Prisma.TransactionClient,
  type: LocationType,
  parentId: string | null | undefined,
  scope: LocationScope,
): Promise<void> {
  if (type === LocationType.warehouse) {
    if (parentId) {
      throw new BadRequestException('Warehouses cannot have a parent location');
    }
    return;
  }
  if (!parentId) {
    throw new BadRequestException(`${type} must have a parent location`);
  }

  const parent = await prisma.storageLocation.findFirst({
    where: {
      id: parentId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      deletedAt: null,
    },
  });
  if (!parent) {
    throw new NotFoundException('Parent location not found');
  }

  if (!parent.is_active) {
    throw new BadRequestException('Parent location is inactive');
  }

  if (!isAllowedParentType(type, parent.type)) {
    throw new BadRequestException({
      code: 'LOCATION_PARENT_TYPE_INVALID',
      message: `Location of type ${type} cannot be child of ${parent.type}.`,
    });
  }
}
