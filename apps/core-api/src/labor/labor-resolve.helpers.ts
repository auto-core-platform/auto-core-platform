import { Prisma } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import {
  toIsoDate,
  validRateSelect,
} from './labor-price-group-rate.helpers.js';
import {
  loadVehicleMakeKey,
  type VehicleMakeKey,
} from '../vehicle/vehicle-make-brand.js';

export const LABOR_TIME_SOURCES = [
  'FITMENT',
  'OPERATION',
  'AMBIGUOUS',
] as const;
export type LaborTimeSource = (typeof LABOR_TIME_SOURCES)[number];
export const LABOR_TIME_AMBIGUITIES = [
  'SEVERAL_TIMES',
  'ENGINE_CODE_MISSING',
] as const;
export type LaborTimeAmbiguity = (typeof LABOR_TIME_AMBIGUITIES)[number];
export type LaborRateSource = 'PRICE_GROUP' | 'OPERATION';

/** One time the user can pick. `fitmentId` null = the operation's general time. */
export interface LaborTimeCandidate {
  fitmentId: string | null;
  standardAw: number;
  make: string | null;
  model: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  engineCode: string | null;
}

/** A time ACP is sure of, or no time and the candidates the user decides between. */
export type LaborTimeResolution =
  | { standardAw: number; timeSource: 'FITMENT' | 'OPERATION' }
  | {
      standardAw: null;
      timeSource: 'AMBIGUOUS';
      ambiguityReason: LaborTimeAmbiguity;
      candidates: LaborTimeCandidate[];
    };

export type ResolvedLaborValues = LaborTimeResolution & {
  hourlyRate: number;
  rateSource: LaborRateSource;
  /** AUT-4352: set when the line is priced with this fixed price instead of time x rate. */
  fixedPriceNet?: number;
};

export interface LaborResolveVehicle {
  make: string;
  model: string;
  year: number;
  engine_code: string | null;
  /** Makes aliases comparable ("VW" fits a Volkswagen); default: spelling only. */
  makeKey?: VehicleMakeKey;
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

export interface LaborResolveOperation extends FixedPriceOperation {
  hourly_rate: Prisma.Decimal | number;
}

export interface FixedPriceOperation {
  standard_aw: Prisma.Decimal | number;
  fixed_price_net?: Prisma.Decimal | number | null;
  fixed_price_follows_price_group?: boolean;
}

/**
 * AUT-4352: the fixed price that applies, or undefined when time x rate does. A price group replaces
 * it only if the operation says so and has a time to price.
 */
export function appliedFixedPrice(
  operation: FixedPriceOperation,
  priceGroupRate: Prisma.Decimal | number | null = null,
): number | undefined {
  if (
    operation.fixed_price_net === null ||
    operation.fixed_price_net === undefined
  ) {
    return undefined;
  }
  const groupReplaces =
    operation.fixed_price_follows_price_group === true &&
    priceGroupRate !== null &&
    Number(operation.standard_aw) > 0;
  return groupReplaces ? undefined : Number(operation.fixed_price_net);
}

/** The `fixedPriceNet` field of a response: present only while a fixed price applies. */
export function fixedPriceField(
  operation: FixedPriceOperation,
  priceGroupRate: Prisma.Decimal | number | null = null,
): { fixedPriceNet?: number } {
  const fixedPriceNet = appliedFixedPrice(operation, priceGroupRate);
  return fixedPriceNet === undefined ? {} : { fixedPriceNet };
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
  const makeKey = vehicle.makeKey ?? normalizeVehicleMakeAlias;
  if (makeKey(fitment.make) !== makeKey(vehicle.make)) return false;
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

/** The matching fitments with a time that set the most fields. */
function mostSpecificMatches(
  fitments: LaborResolveFitment[],
  vehicle: LaborResolveVehicle,
): LaborResolveFitment[] {
  const matches = fitments.filter(
    (fitment) =>
      fitment.standard_aw !== null && fitmentMatches(fitment, vehicle),
  );
  const top = Math.max(0, ...matches.map(specificity));
  return matches.filter((fitment) => specificity(fitment) === top);
}

/**
 * The vehicle as it is and, without an engine code, as it would be with each
 * engine code the fitments know.
 */
function possibleVehicles(
  fitments: LaborResolveFitment[],
  vehicle: LaborResolveVehicle,
): LaborResolveVehicle[] {
  if (vehicle.engine_code?.trim()) return [vehicle];
  const engineCodes = fitments.flatMap((fitment) =>
    fitment.engine_code === null ? [] : [lower(fitment.engine_code)],
  );
  return [
    vehicle,
    ...[...new Set(engineCodes)].map((engine_code) => ({
      ...vehicle,
      engine_code,
    })),
  ];
}

function toCandidate(fitment: LaborResolveFitment): LaborTimeCandidate {
  return {
    fitmentId: fitment.id,
    standardAw: Number(fitment.standard_aw),
    make: fitment.make,
    model: fitment.model,
    yearFrom: fitment.year_from,
    yearTo: fitment.year_to,
    engineCode: fitment.engine_code,
  };
}

function generalCandidate(operationAw: number): LaborTimeCandidate {
  return {
    fitmentId: null,
    standardAw: operationAw,
    make: null,
    model: null,
    yearFrom: null,
    yearTo: null,
    engineCode: null,
  };
}

const compareCandidates = (a: LaborTimeCandidate, b: LaborTimeCandidate) =>
  a.standardAw - b.standardAw ||
  (a.engineCode ?? '').localeCompare(b.engineCode ?? '') ||
  (a.yearFrom ?? 0) - (b.yearFrom ?? 0) ||
  (a.fitmentId ?? '').localeCompare(b.fitmentId ?? '');

/** The candidates of one vehicle: its most specific fitments, else the general time. */
function outcomeOf(
  operationAw: number,
  fitments: LaborResolveFitment[],
  vehicle: LaborResolveVehicle,
): LaborTimeCandidate[] {
  const matches = mostSpecificMatches(fitments, vehicle);
  return matches.length > 0
    ? matches.map(toCandidate)
    : [generalCandidate(operationAw)];
}

const distinctTimes = (candidates: LaborTimeCandidate[]) =>
  new Set(candidates.map((candidate) => candidate.standardAw)).size;

/**
 * The standard time for this vehicle: the most specific matching fitments, else
 * the operation's general time. ACP never guesses: if these (or, without an
 * engine code, those of a possible engine) differ, the result is ambiguous.
 */
export function pickLaborTime(
  operationStandardAw: Prisma.Decimal | number,
  fitments: LaborResolveFitment[],
  vehicle: LaborResolveVehicle | null,
): LaborTimeResolution {
  const operationAw = Number(operationStandardAw);
  if (!vehicle) return { standardAw: operationAw, timeSource: 'OPERATION' };
  const outcomes = possibleVehicles(fitments, vehicle).map((possible) =>
    outcomeOf(operationAw, fitments, possible),
  );
  const [own] = outcomes;
  const all = [
    ...new Map(outcomes.flat().map((c) => [c.fitmentId, c])).values(),
  ];
  if (distinctTimes(all) > 1) {
    return {
      standardAw: null,
      timeSource: 'AMBIGUOUS',
      ambiguityReason:
        distinctTimes(own) > 1 ? 'SEVERAL_TIMES' : 'ENGINE_CODE_MISSING',
      candidates: all.sort(compareCandidates),
    };
  }
  return {
    standardAw: own[0].standardAw,
    timeSource: own[0].fitmentId === null ? 'OPERATION' : 'FITMENT',
  };
}

export function resolveLaborValues(
  operation: LaborResolveOperation,
  fitments: LaborResolveFitment[],
  context: LaborResolveContext,
): ResolvedLaborValues {
  return {
    ...pickLaborTime(operation.standard_aw, fitments, context.vehicle),
    hourlyRate:
      context.priceGroupRate !== null
        ? Number(context.priceGroupRate)
        : Number(operation.hourly_rate),
    rateSource: context.priceGroupRate !== null ? 'PRICE_GROUP' : 'OPERATION',
    ...fixedPriceField(operation, context.priceGroupRate),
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
 * Loads the tenant's vehicle and the customer's active price-group rate valid on `date`.
 * Either id may be omitted; an id from another tenant is "not found".
 */
export async function loadLaborResolveContext(
  prisma: PrismaService,
  tenantId: string,
  ids: {
    vehicleId?: string | null;
    customerId?: string | null;
    /** Service date ("YYYY-MM-DD") that selects the price-group rate; default today. */
    date?: string | null;
  },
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
              select: {
                hourly_rate: true,
                is_active: true,
                rates: validRateSelect(ids.date ?? toIsoDate(new Date())),
              },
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
    vehicle: vehicle && {
      ...vehicle,
      makeKey: await loadVehicleMakeKey(prisma, tenantId),
    },
    priceGroupRate: group?.is_active
      ? (group.rates[0]?.hourly_rate ?? group.hourly_rate)
      : null,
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
