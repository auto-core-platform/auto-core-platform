import { VehicleInventoryRole, type Prisma } from '@prisma/client';
import {
  nameWhere,
  vehicleSearchConditions,
} from '../customer/customer-search-where.js';

/** Vehicle filter for the open-actions search: normalized plate, VIN part or the owner's name in any order. */
export function vehicleNoticeSearchWhere(
  search: string,
): Prisma.VehicleWhereInput {
  const term = search.trim();
  return {
    OR: [...vehicleSearchConditions(term), { customer: nameWhere(term) }],
  };
}

/** `vehicle` clause of the open-actions list: make, ownership and search combine with AND; nothing set adds no clause. */
export function openNoticeVehicleFilter(query: {
  make?: Prisma.VehicleWhereInput;
  search?: string;
  ownership?: 'CUSTOMER' | 'STOCK';
  /** Unresolved cases leave retired vehicles out (AUT-3642); the history keeps them. */
  activeOnly?: boolean;
}): { vehicle?: Prisma.VehicleWhereInput } {
  const and: Prisma.VehicleWhereInput[] = [];
  if (query.activeOnly) and.push({ decommissioned_at: null });
  if (query.make) and.push(query.make);
  if (query.ownership) {
    and.push({
      inventory_role:
        query.ownership === 'CUSTOMER'
          ? VehicleInventoryRole.CUSTOMER
          : { not: VehicleInventoryRole.CUSTOMER },
    });
  }
  if (query.search?.trim()) and.push(vehicleNoticeSearchWhere(query.search));
  if (!and.length) return {};
  return { vehicle: and.length === 1 ? and[0] : { AND: and } };
}
