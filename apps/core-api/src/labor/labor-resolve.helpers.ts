import { Prisma } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';

export type LaborTimeSource = 'FITMENT' | 'OPERATION';
export type LaborRateSource = 'PRICE_GROUP' | 'OPERATION';

export interface ResolvedLaborValues {
  standardAw: number;
  hourlyRate: number;
  timeSource: LaborTimeSource;
  rateSource: LaborRateSource;
}

export interface LaborResolveVehicle {
  make: string;
  model: string;
  year: number;
  engine_code: string | null;
}

export interface LaborResolveFitment {
  id: string;
  make: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_code: string | null;
  standard_aw: Prisma.Decimal | number | null;
}

export interface LaborResolveOperation {
  standard_aw: Prisma.Decimal | number;
  hourly_rate: Prisma.Decimal | number;
}

/** Context for one resolution: the vehicle and the customer's active price-group rate. */
export interface LaborResolveContext {
  vehicle: LaborResolveVehicle | null;
  priceGroupRate: Prisma.Decimal | number | null;
}

const lower = (value: string) => value.trim().toLowerCase();

function fitmentMatches(
  fitment: LaborResolveFitment,
  vehicle: LaborResolveVehicle,
): boolean {
  if (
    normalizeVehicleMakeAlias(fitment.make) !==
    normalizeVehicleMakeAlias(vehicle.make)
  ) {
    return false;
  }
  if (lower(fitment.model) !== lower(vehicle.model)) return false;
  if (fitment.year_from !== null && vehicle.year < fitment.year_from) {
    return false;
  }
  if (fitment.year_to !== null && vehicle.year > fitment.year_to) return false;
  if (fitment.engine_code !== null) {
    return (
      vehicle.engine_code !== null &&
      lower(fitment.engine_code) === lower(vehicle.engine_code)
    );
  }
  return true;
}

function specificity(fitment: LaborResolveFitment): number {
  return (
    1 +
    (fitment.year_from !== null ? 1 : 0) +
    (fitment.year_to !== null ? 1 : 0) +
    (fitment.engine_code !== null ? 1 : 0)
  );
}

function isBetter(a: LaborResolveFitment, b: LaborResolveFitment): boolean {
  const diff = specificity(a) - specificity(b);
  return diff > 0 || (diff === 0 && a.id < b.id);
}

/**
 * The most specific matching fitment that carries a standard time: more set
 * fields win, ties go to the lowest id.
 */
export function pickFitmentStandardAw(
  fitments: LaborResolveFitment[],
  vehicle: LaborResolveVehicle,
): number | null {
  const candidates = fitments.filter(
    (fitment) =>
      fitment.standard_aw !== null && fitmentMatches(fitment, vehicle),
  );
  const best = candidates.reduce<LaborResolveFitment | undefined>(
    (winner, fitment) =>
      winner && !isBetter(fitment, winner) ? winner : fitment,
    undefined,
  );
  return best?.standard_aw == null ? null : Number(best.standard_aw);
}

/** Prisma filter for fitments that fit the vehicle (make, model, year range, engine code). */
export function buildVehicleFitmentWhere(
  vehicle: LaborResolveVehicle,
): Prisma.LaborFitmentWhereInput {
  const { make, model, year, engine_code } = vehicle;
  return {
    make: { equals: make, mode: 'insensitive' },
    model: { equals: model, mode: 'insensitive' },
    AND: [
      { OR: [{ year_from: null }, { year_from: { lte: year } }] },
      { OR: [{ year_to: null }, { year_to: { gte: year } }] },
      engine_code
        ? {
            OR: [
              { engine_code: null },
              { engine_code: { equals: engine_code, mode: 'insensitive' } },
            ],
          }
        : { engine_code: null },
    ],
  };
}

export function resolveLaborValues(
  operation: LaborResolveOperation,
  fitments: LaborResolveFitment[],
  context: LaborResolveContext,
): ResolvedLaborValues {
  const fitmentAw = context.vehicle
    ? pickFitmentStandardAw(fitments, context.vehicle)
    : null;
  return {
    standardAw: fitmentAw ?? Number(operation.standard_aw),
    hourlyRate:
      context.priceGroupRate !== null
        ? Number(context.priceGroupRate)
        : Number(operation.hourly_rate),
    timeSource: fitmentAw !== null ? 'FITMENT' : 'OPERATION',
    rateSource: context.priceGroupRate !== null ? 'PRICE_GROUP' : 'OPERATION',
  };
}

/** Operations of this make, plus make-less ones. */
export function buildMakeBrandWhere(
  makeBrandId: number | null | undefined,
): Prisma.LaborOperationWhereInput | null {
  return makeBrandId === null || makeBrandId === undefined
    ? null
    : { OR: [{ make_brand_id: makeBrandId }, { make_brand_id: null }] };
}

/**
 * Loads the tenant's vehicle and the customer's active price-group rate.
 * Either id may be omitted; an id from another tenant is "not found".
 */
export async function loadLaborResolveContext(
  prisma: PrismaService,
  tenantId: string,
  ids: { vehicleId?: string | null; customerId?: string | null },
): Promise<LaborResolveContext> {
  const [vehicle, customer] = await Promise.all([
    ids.vehicleId
      ? prisma.vehicle.findFirst({
          where: { id: ids.vehicleId, tenant_id: tenantId },
          select: { make: true, model: true, year: true, engine_code: true },
        })
      : null,
    ids.customerId
      ? prisma.customer.findFirst({
          where: { id: ids.customerId, tenant_id: tenantId },
          select: {
            labor_price_group: {
              select: { hourly_rate: true, is_active: true },
            },
          },
        })
      : null,
  ]);
  if (ids.vehicleId && !vehicle) {
    throw new NotFoundException(`Vehicle ${ids.vehicleId} not found`);
  }
  if (ids.customerId && !customer) {
    throw new NotFoundException(`Customer ${ids.customerId} not found`);
  }
  const group = customer?.labor_price_group;
  return {
    vehicle,
    priceGroupRate: group?.is_active ? group.hourly_rate : null,
  };
}

/** Fitments with a standard time for the given operations, grouped by operation id. */
export async function loadFitmentsByOperation(
  prisma: PrismaService,
  tenantId: string,
  operationIds: string[],
): Promise<Map<string, LaborResolveFitment[]>> {
  const rows = await prisma.laborFitment.findMany({
    where: {
      tenant_id: tenantId,
      labor_operation_id: { in: operationIds },
      standard_aw: { not: null },
    },
    select: {
      id: true,
      labor_operation_id: true,
      make: true,
      model: true,
      year_from: true,
      year_to: true,
      engine_code: true,
      standard_aw: true,
    },
  });
  const byOperation = new Map<string, LaborResolveFitment[]>();
  for (const row of rows) {
    const list = byOperation.get(row.labor_operation_id) ?? [];
    list.push(row);
    byOperation.set(row.labor_operation_id, list);
  }
  return byOperation;
}
