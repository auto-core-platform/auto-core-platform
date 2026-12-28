import { Prisma } from '@prisma/client';
import type { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import type { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import {
  VEHICLE_IDENTITY_RESET,
  normalizeVehicleIdentityValue,
  normalizeVehicleVin,
} from './vehicle-identity.util.js';
import { UNKNOWN_VEHICLE_YEAR } from './vehicle-incomplete.util.js';

export interface ExistingVehicleIdentity {
  id: string;
  vin: string | null;
  plate: string | null;
  year?: number;
  identity_resolution_generation?: string | null;
  identity_resolution_token?: string | null;
}

export function buildVehicleCreatePayload(
  dto: CreateVehicleDto,
  tenantId: string,
): Prisma.VehicleUncheckedCreateInput {
  const { customer_id, vin, custom_fields, ...scalarData } = dto;

  return {
    ...scalarData,
    // AUT-2836: a year nobody knows is stored as "unknown", never invented.
    year: scalarData.year ?? UNKNOWN_VEHICLE_YEAR,
    ...(vin !== undefined ? { vin: normalizeVehicleVin(vin) } : {}),
    ...(custom_fields !== undefined
      ? { custom_fields: custom_fields as Prisma.InputJsonValue }
      : {}),
    tenant_id: tenantId,
    customer_id: customer_id ?? null,
  };
}

export function buildVehicleUpdatePayload(
  existingVehicle: ExistingVehicleIdentity,
  updateVehicleDto: UpdateVehicleDto,
): Prisma.VehicleUncheckedUpdateManyInput {
  // owner_valid_from and keep_party_ids steer the OWNER hand-over, expected_values the conflict guard; no columns.
  const {
    customer_id,
    vin,
    custom_fields,
    owner_valid_from,
    expected_values,
    keep_party_ids,
    ...scalarData
  } = updateVehicleDto;
  void owner_valid_from;
  void expected_values;
  void keep_party_ids;
  const identityChanged = hasVehicleIdentityChanged(
    existingVehicle,
    updateVehicleDto,
  );

  return {
    ...scalarData,
    ...(vin !== undefined ? { vin: normalizeVehicleVin(vin) } : {}),
    ...(custom_fields !== undefined
      ? { custom_fields: custom_fields as Prisma.InputJsonValue }
      : {}),
    ...(customer_id !== undefined ? { customer_id } : {}),
    ...(identityChanged
      ? { ...VEHICLE_IDENTITY_RESET, identity_resolution_token: null }
      : {}),
  };
}

export function hasVehicleIdentityChanged(
  existingVehicle: Pick<ExistingVehicleIdentity, 'vin' | 'plate'>,
  updateVehicleDto: { vin?: string | null; plate?: string | null },
): boolean {
  const vinChanged =
    updateVehicleDto.vin !== undefined &&
    (normalizeVehicleVin(existingVehicle.vin) ?? '') !==
      (normalizeVehicleVin(updateVehicleDto.vin) ?? '');

  const plateChanged =
    updateVehicleDto.plate !== undefined &&
    normalizeVehicleIdentityValue(existingVehicle.plate) !==
      normalizeVehicleIdentityValue(updateVehicleDto.plate);

  return vinChanged || plateChanged;
}

/**
 * Optimistic guard for identity-sensitive updates: the row must still carry the
 * VIN, plate and resolution state that were read before the write.
 */
export function buildVehicleIdentityGuard(
  id: string,
  tenantId: string,
  existingVehicle: ExistingVehicleIdentity,
  expectedWhere?: Prisma.VehicleWhereInput,
): Prisma.VehicleWhereInput {
  return {
    ...expectedWhere,
    id,
    tenant_id: tenantId,
    vin: existingVehicle.vin,
    plate: existingVehicle.plate,
    identity_resolution_generation:
      existingVehicle.identity_resolution_generation ?? null,
    identity_resolution_token:
      existingVehicle.identity_resolution_token ?? null,
  };
}
