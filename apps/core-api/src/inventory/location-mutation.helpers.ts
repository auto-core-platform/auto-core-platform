import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { LocationType, Prisma, type StorageLocation } from '@prisma/client';
import {
  LOCATION_CODE_INVALID_CHARS,
  LOCATION_CODE_PATTERN,
} from './dto/create-location.dto.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  isAllowedParentType,
  type LocationScope,
  validateLocationHierarchy,
} from './location-hierarchy.helpers.js';
import { STOCK_ENABLED_LOCATION_TYPES } from './ledger.service.js';

/** Codes are stored trimmed and upper-case so scanner and typed input hit the same location. */
export function normalizeLocationCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Codes go on labels and scanners: only A-Z, 0-9 and "-" after normalisation (AUT-2565). */
export function assertLocationCodeFormat(code: string): void {
  if (code === '' || LOCATION_CODE_PATTERN.test(code)) return;
  throw new BadRequestException({
    code: LOCATION_CODE_INVALID_CHARS,
    message: 'code may only contain A-Z, 0-9 and "-"',
    field_issues: [{ field: 'code', code: LOCATION_CODE_INVALID_CHARS }],
  });
}

function locationCodeExists(): ConflictException {
  return new ConflictException({
    code: 'LOCATION_CODE_EXISTS',
    field: 'code',
    message: 'Location code already exists at this site',
  });
}

/** A concurrent write that slips past the pre-check hits the unique index: same 409 as the check. */
async function mapCodeConflict<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw locationCodeExists();
    }
    throw error;
  }
}

export async function createStorageLocation(
  prisma: PrismaService,
  scope: LocationScope,
  data: {
    name: string;
    code: string;
    type: LocationType;
    parentId?: string;
  },
) {
  await validateLocationHierarchy(prisma, data.type, data.parentId, scope);

  const code = normalizeLocationCode(data.code);
  assertLocationCodeFormat(code);
  await assertCodeAvailable(prisma, scope, code);

  return mapCodeConflict(() =>
    prisma.storageLocation.create({
      data: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        name: data.name,
        code,
        type: data.type,
        parent_id: data.parentId,
      },
    }),
  );
}

export async function updateStorageLocation(
  prisma: PrismaService | Prisma.TransactionClient,
  scope: LocationScope,
  id: string,
  data: {
    name?: string;
    code?: string;
    type?: LocationType;
    parentId?: string;
    isActive?: boolean;
  },
) {
  const location = await prisma.storageLocation.findFirst({
    where: {
      id,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      deletedAt: null,
    },
  });
  if (!location) {
    throw new NotFoundException('Location not found');
  }
  if (location.is_system) {
    throw new ConflictException('System locations cannot be changed');
  }

  const code =
    data.code === undefined ? undefined : normalizeLocationCode(data.code);
  // Existing codes with other characters stay editable; only a changed code has to match.
  if (code !== undefined && code !== normalizeLocationCode(location.code)) {
    assertLocationCodeFormat(code);
  }
  await validateLocationUpdatePayload(
    prisma,
    scope,
    id,
    { ...data, code },
    location,
  );

  await mapCodeConflict(() =>
    prisma.storageLocation.updateMany({
      where: { id, tenant_id: scope.tenantId, site_id: scope.siteId },
      data: {
        name: data.name,
        code,
        type: data.type,
        parent_id: data.parentId,
        is_active: data.isActive,
      },
    }),
  );
  if (data.isActive === false) {
    await deactivateDescendants(prisma, scope, id);
  }

  const updated = await prisma.storageLocation.findFirst({
    where: { id, tenant_id: scope.tenantId, site_id: scope.siteId },
  });
  if (!updated) {
    throw new NotFoundException('Location not found');
  }
  return updated;
}

/** A deactivated location takes its sub-locations with it, so no active child hangs under an inactive parent. */
async function deactivateDescendants(
  prisma: PrismaService | Prisma.TransactionClient,
  scope: LocationScope,
  id: string,
): Promise<void> {
  let parentIds = [id];
  while (parentIds.length > 0) {
    const children = await prisma.storageLocation.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        parent_id: { in: parentIds },
      },
      select: { id: true },
    });
    parentIds = children.map((child) => child.id);
    if (parentIds.length > 0) {
      await prisma.storageLocation.updateMany({
        where: {
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          id: { in: parentIds },
        },
        data: { is_active: false },
      });
    }
  }
}

type LocationUpdateData = {
  name?: string;
  code?: string;
  type?: LocationType;
  parentId?: string;
  isActive?: boolean;
};

type LocationDb = PrismaService | Prisma.TransactionClient;

async function assertCodeAvailable(
  prisma: LocationDb,
  scope: LocationScope,
  code: string,
): Promise<void> {
  const existing = await prisma.storageLocation.findFirst({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      code,
      deletedAt: null,
    },
  });
  if (existing) {
    throw locationCodeExists();
  }
}

async function assertHierarchyUpdate(
  prisma: LocationDb,
  scope: LocationScope,
  id: string,
  data: LocationUpdateData,
  location: StorageLocation,
): Promise<void> {
  const typeChanged = data.type !== undefined && data.type !== location.type;
  const parentChanged =
    data.parentId !== undefined && data.parentId !== location.parent_id;
  if (!typeChanged && !parentChanged) return;
  const parentId = data.parentId ?? location.parent_id;
  if (parentId === id) {
    throw new BadRequestException('Cannot set location as its own parent');
  }
  const newType = data.type ?? location.type;
  await validateLocationHierarchy(prisma, newType, parentId, scope);
  if (typeChanged) {
    await assertTypeChangeAllowed(prisma, scope, id, location.type, newType);
  }
}

/** A type change keeps every child valid and never strands stock in a bin that can no longer hold it. */
async function assertTypeChangeAllowed(
  prisma: LocationDb,
  scope: LocationScope,
  id: string,
  oldType: LocationType,
  newType: LocationType,
): Promise<void> {
  const children = await prisma.storageLocation.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      parent_id: id,
      deletedAt: null,
    },
    select: { type: true },
  });
  if (children.some((child) => !isAllowedParentType(child.type, newType))) {
    throw new BadRequestException({
      code: 'LOCATION_PARENT_TYPE_INVALID',
      message: `Sub-locations cannot be children of ${newType}.`,
    });
  }
  if (
    STOCK_ENABLED_LOCATION_TYPES.has(oldType) &&
    !STOCK_ENABLED_LOCATION_TYPES.has(newType)
  ) {
    const stockCount = await prisma.inventoryStock.count({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        location_id: id,
        quantity_on_hand: { not: 0 },
      },
    });
    if (stockCount > 0) {
      throw new ConflictException({
        code: 'LOCATION_HAS_STOCK',
        message: 'Cannot change the type of a location containing stock.',
        stockCount: String(stockCount),
      });
    }
  }
}

async function validateLocationUpdatePayload(
  prisma: LocationDb,
  scope: LocationScope,
  id: string,
  data: LocationUpdateData,
  location: StorageLocation,
): Promise<void> {
  if (data.code && data.code !== location.code) {
    await assertCodeAvailable(prisma, scope, data.code);
  }
  if (data.isActive === true && !location.is_active && location.parent_id) {
    await assertParentActive(prisma, scope, location.parent_id);
  }
  await assertHierarchyUpdate(prisma, scope, id, data, location);
}

async function assertParentActive(
  prisma: PrismaService | Prisma.TransactionClient,
  scope: LocationScope,
  parentId: string,
): Promise<void> {
  const parent = await prisma.storageLocation.findFirst({
    where: { id: parentId, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: { is_active: true },
  });
  if (parent && !parent.is_active) {
    throw new BadRequestException('Activate the parent location first');
  }
}
