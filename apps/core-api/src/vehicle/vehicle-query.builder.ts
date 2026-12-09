import { Prisma, VehicleInventoryRole } from '@prisma/client';
import { normalizePlate } from './vehicle-plate.util.js';

export interface VehiclePaginationParams {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
}

/** List filter: customer vehicles, dealer stock (USED/NEW/DEMO) or both (AUT-1758). */
export const VEHICLE_KINDS = ['customer', 'stock', 'all'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

export function vehicleKindWhere(kind?: VehicleKind): Prisma.VehicleWhereInput {
  if (kind === 'customer') {
    return { inventory_role: VehicleInventoryRole.CUSTOMER };
  }
  if (kind === 'stock') {
    return {
      inventory_role: {
        in: [
          VehicleInventoryRole.USED,
          VehicleInventoryRole.NEW,
          VehicleInventoryRole.DEMO,
        ],
      },
    };
  }
  return {};
}

export class VehicleQueryBuilder {
  static readonly DEFAULT_PAGE = 1;
  static readonly DEFAULT_PAGE_SIZE = 25;
  /** Larger requests are clamped, not rejected (AUT-807): a client that walks pages cannot pull big pages. */
  static readonly MAX_PAGE_SIZE = 50;
  static readonly DEFAULT_SORT_DIRECTION = 'desc' as const;

  static buildWhere(
    tenantId: string,
    search?: string,
    kind?: VehicleKind,
  ): Prisma.VehicleWhereInput {
    const kindWhere = vehicleKindWhere(kind);
    if (!search) {
      return { tenant_id: tenantId, ...kindWhere };
    }

    // Same normalisation as the global search (AUT-662): "W 12345AB" / "w12345ab" find "W-12345AB",
    // and a VIN typed with spaces still matches.
    const plateNormalized = normalizePlate(search);
    const vinCompact = search.replace(/\s+/g, '');
    const normalizedFilters: Prisma.VehicleWhereInput[] = [];
    if (plateNormalized) {
      normalizedFilters.push({
        plate_normalized: { contains: plateNormalized },
      });
    }
    if (vinCompact && vinCompact !== search) {
      normalizedFilters.push({
        vin: { contains: vinCompact, mode: 'insensitive' },
      });
    }

    return {
      tenant_id: tenantId,
      ...kindWhere,
      OR: [
        ...normalizedFilters,
        { make: { contains: search, mode: 'insensitive' } },
        { model: { contains: search, mode: 'insensitive' } },
        { plate: { contains: search, mode: 'insensitive' } },
        { vin: { contains: search, mode: 'insensitive' } },
        { engine_code: { contains: search, mode: 'insensitive' } },
        {
          customer: {
            OR: [
              { first_name: { contains: search, mode: 'insensitive' } },
              { last_name: { contains: search, mode: 'insensitive' } },
              { company_name: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      ],
    };
  }

  static computeOrderBy(
    sortField?: string,
    sortDirection: 'asc' | 'desc' = VehicleQueryBuilder.DEFAULT_SORT_DIRECTION,
  ): Prisma.VehicleOrderByWithRelationInput {
    switch (sortField) {
      case 'make':
        return { make: sortDirection };
      case 'model':
        return { model: sortDirection };
      case 'year':
        return { year: sortDirection };
      case 'plate':
        return { plate: sortDirection };
      case 'vin':
        return { vin: sortDirection };
      case 'customer':
        return { customer: { last_name: sortDirection } };
      default:
        return { createdAt: sortDirection };
    }
  }

  static resolvePagination(
    page?: number,
    pageSize?: number,
  ): VehiclePaginationParams {
    const resolvedPage = page && page > 0 ? page : this.DEFAULT_PAGE;
    const requestedSize =
      pageSize && pageSize > 0 ? pageSize : this.DEFAULT_PAGE_SIZE;
    const resolvedPageSize = Math.min(requestedSize, this.MAX_PAGE_SIZE);
    const skip = (resolvedPage - 1) * resolvedPageSize;

    return {
      page: resolvedPage,
      pageSize: resolvedPageSize,
      skip,
      take: resolvedPageSize,
    };
  }
}
