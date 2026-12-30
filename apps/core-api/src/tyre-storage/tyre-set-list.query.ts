import type { Prisma } from '@prisma/client';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { formatTyreSetNumber } from './tyre-set-number.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';

/** MCP offset cursors and optional vehicle filter extend the REST list query. */
export type TyreSetListQuery = TyreSetListQueryDto & {
  vehicleId?: string;
  skip?: number;
};

/** Season alternatives of the `feeOpen` filter; null while no fee is configured (nothing is open then). */
export type TyreSetFeeOpenClauses = Prisma.TyreSetWhereInput[] | null;

function applyFeeOpenFilter(
  where: Prisma.TyreSetWhereInput,
  feeOpen: boolean | undefined,
  periodClauses: TyreSetFeeOpenClauses | undefined,
): void {
  if (!feeOpen) {
    return;
  }
  if (!periodClauses) {
    where.id = { in: [] };
    return;
  }
  where.AND = [
    { status: 'IN_STORAGE' },
    {
      OR: [
        ...periodClauses,
        { storage_fee_line_item_id: null },
        {
          storage_fee_line: {
            is: {
              workshop_task: { workshop_order: { status: 'CANCELLED' } },
            },
          },
        },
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

function textClause(term: string): { contains: string; mode: 'insensitive' } {
  return { contains: term, mode: 'insensitive' };
}

function plateClauses(term: string): Prisma.VehicleWhereInput[] {
  // plate_normalized collapses spaces, hyphens and dots; a separator-only term matches no plate.
  const normalized = normalizePlate(term);
  return [
    ...(normalized ? [{ plate_normalized: { contains: normalized } }] : []),
    { plate: textClause(term) },
    { vin: textClause(term) },
  ];
}

/** TS-42 / ts42 is shorthand for TS-000042. */
export function tyreSetNumberFilter(term: string): Prisma.StringFilter {
  const short = /^ts-?(\d{1,6})$/i.exec(term);
  return short
    ? { equals: formatTyreSetNumber(Number(short[1])) }
    : textClause(term);
}

/** Every word must hit first name, last name or company name, so "markus gruber" works in either order. */
function customerWordsWhere(terms: string[]): Prisma.CustomerWhereInput {
  return {
    AND: terms.map((word) => ({
      OR: [
        { first_name: textClause(word) },
        { last_name: textClause(word) },
        { company_name: textClause(word) },
      ],
    })),
  };
}

/** Same fields as the Ctrl+K tyre-set provider: number, label, plate/VIN, customer, rack/bin and brand; the list also finds a size. */
function applyNumberSearchFilter(
  where: Prisma.TyreSetWhereInput,
  search?: string,
): void {
  const term = search?.trim();
  if (!term) {
    return;
  }
  const words = term.split(/\s+/);
  const searchClause: Prisma.TyreSetWhereInput = {
    OR: [
      { number: tyreSetNumberFilter(term) },
      { label: textClause(term) },
      { bin_label: textClause(term) },
      { brand: textClause(term) },
      { model: textClause(term) },
      { dimension: textClause(term) },
      { location: { code: textClause(term) } },
      { vehicle: { OR: plateClauses(term) } },
      { customer: customerWordsWhere(words) },
    ],
  };
  appendAnd(where, searchClause);
}

/** `ids` come from `loadTyreSetIdsByCondition`: the finding is not a column of the set. */
function applyConditionFilter(
  where: Prisma.TyreSetWhereInput,
  ids?: string[] | null,
): void {
  if (ids) appendAnd(where, { id: { in: ids } });
}

function appendAnd(
  where: Prisma.TyreSetWhereInput,
  clause: Prisma.TyreSetWhereInput,
): void {
  where.AND = [...(where.AND ? [where.AND].flat() : []), clause];
}

export function buildTyreSetListWhere(
  tenantId: string,
  siteId: string,
  query: TyreSetListQuery,
  feeOpenClauses?: TyreSetFeeOpenClauses,
  conditionIds?: string[] | null,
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
  applyFeeOpenFilter(where, query.feeOpen, feeOpenClauses);
  applyVehicleSearchFilter(where, query.vehicleSearch);
  applyNumberSearchFilter(where, query.search);
  applyConditionFilter(where, conditionIds);
  return where;
}
