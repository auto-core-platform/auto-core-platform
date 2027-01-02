import {
  VehicleNoticeStatus,
  VehicleNoticeType,
  type Prisma,
} from '@prisma/client';

/** Parties active on `day` (a UTC date-only value): `valid_from <= day < valid_to`, blank bounds open. */
export function activeOnDay(day: Date): Prisma.VehiclePartyWhereInput {
  return {
    AND: [
      { OR: [{ valid_from: null }, { valid_from: { lte: day } }] },
      { OR: [{ valid_to: null }, { valid_to: { gt: day } }] },
    ],
  };
}

export function activePartyWhere(
  tenantId: string,
  vehicleId: string,
  day: Date,
): Prisma.VehiclePartyWhereInput {
  return { tenant_id: tenantId, vehicle_id: vehicleId, ...activeOnDay(day) };
}

/** Notice types that carry a due date of the vehicle: service and German HU/AU (AUT-4309). */
export const DUE_DATE_NOTICE_TYPES: VehicleNoticeType[] = [
  VehicleNoticeType.SERVICE_DUE,
  VehicleNoticeType.HU_AU_DUE,
];

/** Open SERVICE_DUE and HU_AU_DUE notices of a vehicle, soonest due date first. */
export const OPEN_SERVICE_DUE = {
  type: { in: DUE_DATE_NOTICE_TYPES },
  status: VehicleNoticeStatus.OPEN,
} as const;

export function openServiceDueWhere(
  tenantId: string,
  vehicleId: string,
): Prisma.VehicleNoticeWhereInput {
  return { tenant_id: tenantId, vehicle_id: vehicleId, ...OPEN_SERVICE_DUE };
}

export const OPEN_DUE_DATE_LIMIT = 25;

/** Open notices of every type a vehicle detail carries; the response splits them by type. */
export const OPEN_NOTICE_DETAIL_LIMIT = 50;
