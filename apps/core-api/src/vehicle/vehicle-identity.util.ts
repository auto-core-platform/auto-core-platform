import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isValidVinFormat, normalizeVin } from '../import/vin.validation.js';

export const VEHICLE_VIN_INVALID_CODE = 'VEHICLE_VIN_INVALID';

/** Canonical VIN: no spaces/hyphens, upper case. Empty input becomes null. */
export function normalizeVehicleVin(
  value: string | null | undefined,
): string | null {
  return normalizeVin(value);
}

/** Rejects a non-empty VIN that is not 17 characters of the VIN charset (no I, O, Q). */
export function assertVehicleVin(value: string | null | undefined): void {
  const vin = normalizeVin(value);
  if (vin !== null && !isValidVinFormat(vin)) {
    throw new BadRequestException({
      code: VEHICLE_VIN_INVALID_CODE,
      message: 'vin must be 17 characters of A-Z (without I, O, Q) and 0-9',
      field: 'vin',
    });
  }
}

export function normalizeVehicleIdentityValue(
  value: string | null | undefined,
): string {
  return value?.trim().toUpperCase() ?? '';
}

export function normalizeVehicleIdentityValueOrNull(
  value: string | null | undefined,
): string | null {
  const normalizedValue = normalizeVehicleIdentityValue(value);
  return normalizedValue || null;
}

export function createIdentityInputFingerprint(
  vin: string | null | undefined,
  plate: string | null | undefined,
): string {
  const normalizedVin = normalizeVehicleVin(vin) ?? '';
  const normalizedPlate = normalizeVehicleIdentityValue(plate);

  return createHash('sha256')
    .update(`${normalizedVin}|${normalizedPlate}`, 'utf8')
    .digest('hex');
}

export function stripVehicleIdentityResolutionState<
  T extends {
    identity_resolution_generation?: string | null;
    identity_resolution_token?: string | null;
  },
>(vehicle: T) {
  const {
    identity_resolution_generation: identityResolutionGeneration,
    identity_resolution_token: identityResolutionToken,
    ...publicVehicle
  } = vehicle;
  void identityResolutionGeneration;
  void identityResolutionToken;
  return publicVehicle;
}

export const VEHICLE_IDENTITY_RESET = {
  make_brand_id: null,
  hsn: null,
  tsn: null,
  identity_keys: Prisma.JsonNull,
  identity_input_fingerprint: null,
  identity_resolved_at: null,
} satisfies Prisma.VehicleUpdateInput & Prisma.VehicleUncheckedUpdateInput;
