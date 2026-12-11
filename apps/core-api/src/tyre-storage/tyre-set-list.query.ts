import type { Prisma } from '@prisma/client';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { formatTyreSetNumber } from './tyre-set-number.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';

/** MCP offset cursors and optional vehicle filter extend the REST list query. */
export type TyreSetListQuery = TyreSetListQueryDto & {
  vehicleId?: string;
  skip?: number;
};

/** Storage season for the `feeOpen` filter; null while no fee is configured (nothing is open then). */
export type TyreSetFeeOpenPeriod = string | null;

function applyFeeOpenFilter(
  where: Prisma.TyreSetWhereInput,
  feeOpen: boolean | undefined,
  period: TyreSetFeeOpenPeriod | undefined,
): void {
  if (!feeOpen) {
    return;
  }
  if (!period) {
    where.id = { in: [] };
    return;
  }
  where.AND = [
    { status: 'IN_STORAGE' },
    {
      OR: [
        { storage_fee_period: null },
        { storage_fee_period: { not: period } },
      ],
    },
  ];
}

export function tyreSetListSkipOffset(
  query: TyreSetListQuery,
  pageSize: number,
): number {
  const page = query.page && query.page > 0 ? query.page : 1;
  if (query.skip !== undefined && query.skip >= 0) {
    return query.skip;
  }
  return (page - 1) * pageSize;
}

function applyStatusFilter(
  where: Prisma.TyreSetWhereInput,
  status: TyreSetListQuery['status'],
): void {
  if (!status) {
    return;
  }
  where.status =
    status === 'ON_VEHICLE'
      ? // Sets checked out before AUT-831 are still stored as RETURNED.
        { in: ['ON_VEHICLE', 'RETURNED'] }
      : status;
}

function applyDueFilter(
  where: Prisma.TyreSetWhereInput,
  dueFrom?: string,
  dueTo?: string,
): void {
  if (!dueFrom && !dueTo) {
    return;
  }
  where.planned_swap_on = {};
  if (dueFrom) {
    where.planned_swap_on.gte = new Date(dueFrom);
  }
  if (dueTo) {
    where.planned_swap_on.lte = new Date(dueTo);
  }
}

function applyVehicleSearchFilter(
  where: Prisma.TyreSetWhereInput,
  vehicleSearch?: string,
): void {
  if (!vehicleSearch) {
    return;
  }
  const term = vehicleSearch.trim();
  // plate_normalized is what a plate typed with spaces, hyphens or dots collapses to; a term of only separators searches for nothing.
  const normalized = normalizePlate(term);
  if (normalized) {
    where.vehicle = {
      OR: [
        { plate_normalized: { contains: normalized } },
        { plate: { contains: term, mode: 'insensitive' } },
        { vin: { contains: term, mode: 'insensitive' } },
      ],
    };
  }
}

function applyNumberSearchFilter(
  where: Prisma.TyreSetWhereInput,
  search?: string,
): void {
  const term = search?.trim();
  if (term) {
    // TS-42 / ts42 is shorthand for TS-000042.
    const short = /^ts-?(\d{1,6})$/i.exec(term);
    where.number = short
      ? { equals: formatTyreSetNumber(Number(short[1])) }
      : { contains: term, mode: 'insensitive' };
  }
}

export function buildTyreSetListWhere(
  tenantId: string,
  siteId: string,
  query: TyreSetListQuery,
  feeOpenPeriod?: TyreSetFeeOpenPeriod,
): Prisma.TyreSetWhereInput {
  const where: Prisma.TyreSetWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
  };
  if (query.customerId) where.customer_id = query.customerId;
  if (query.vehicleId) where.vehicle_id = query.vehicleId;
  if (query.locationId) where.location_id = query.locationId;
  if (query.season) where.season = query.season;
  applyStatusFilter(where, query.status);
  applyDueFilter(where, query.dueFrom, query.dueTo);
  applyFeeOpenFilter(where, query.feeOpen, feeOpenPeriod);
  applyVehicleSearchFilter(where, query.vehicleSearch);
  applyNumberSearchFilter(where, query.search);
  return where;
}
