import { LocationType, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { LocationScope } from './location-hierarchy.helpers.js';
import { STOCK_ENABLED_LOCATION_TYPES } from './ledger.service.js';

const listWhere = (
  scope: LocationScope,
  includeInactive = false,
): Prisma.StorageLocationWhereInput => ({
  tenant_id: scope.tenantId,
  site_id: scope.siteId,
  is_system: false,
  deletedAt: null,
  ...(includeInactive ? {} : { is_active: true }),
});

export type LocationListItem = Prisma.StorageLocationGetPayload<{
  include: {
    parent: true;
    _count: { select: { children: true; stocks: true } };
  };
}>;

export type LocationTreeNode = LocationListItem & {
  children: LocationTreeNode[];
};

export function toLocationTree(
  locations: LocationListItem[],
  parentId: string | null = null,
): LocationTreeNode[] {
  return locations
    .filter((location) => location.parent_id === parentId)
    .map((location) => ({
      ...location,
      children: toLocationTree(locations, location.id),
    }));
}

export async function findScopedLocations<
  TInclude extends Prisma.StorageLocationInclude,
>(
  prisma: PrismaService,
  scope: LocationScope,
  include: TInclude,
  includeInactive = false,
) {
  return prisma.storageLocation.findMany({
    where: listWhere(scope, includeInactive),
    orderBy: { name: 'asc' },
    include,
  });
}

export async function findScopedLocationChildren(
  prisma: PrismaService,
  scope: LocationScope,
  parentId: string,
) {
  return prisma.storageLocation.findMany({
    where: { ...listWhere(scope), parent_id: parentId },
    orderBy: { name: 'asc' },
    include: {
      _count: {
        select: { children: true, stocks: true },
      },
    },
  });
}

export async function findScopedLocationBins(
  prisma: PrismaService,
  scope: LocationScope,
) {
  return prisma.storageLocation.findMany({
    where: { ...listWhere(scope), type: LocationType.bin },
    orderBy: { name: 'asc' },
    include: { parent: true },
  });
}

/**
 * Adds `_count.countableStocks`: positions with stock on hand in countable location types, the same rule a stocktake
 * snapshot uses. `_count.stocks` stays the raw row count (emptied bins keep their row at quantity 0).
 */
export async function withCountableStocks<
  T extends { id: string; _count: { children: number; stocks: number } },
>(
  prisma: PrismaService,
  scope: LocationScope,
  locations: T[],
): Promise<(T & { _count: T['_count'] & { countableStocks: number } })[]> {
  const grouped = await prisma.inventoryStock.groupBy({
    by: ['location_id'],
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      quantity_on_hand: { gt: 0 },
      location_id: { in: locations.map((location) => location.id) },
      location: {
        deletedAt: null,
        type: { in: [...STOCK_ENABLED_LOCATION_TYPES] },
      },
    },
    _count: { _all: true },
  });
  const byLocation = new Map(
    grouped.map((row) => [row.location_id, row._count._all]),
  );
  return locations.map((location) => ({
    ...location,
    _count: {
      ...location._count,
      countableStocks: byLocation.get(location.id) ?? 0,
    },
  }));
}
