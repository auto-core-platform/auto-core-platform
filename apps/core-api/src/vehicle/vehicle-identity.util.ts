import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isAcceptedVehicleVin,
  normalizeVin,
} from '../import/vin.validation.js';

export const VEHICLE_VIN_INVALID_CODE = 'VEHICLE_VIN_INVALID';

/** Canonical VIN: no spaces/hyphens, upper case. Empty input becomes null. */
export function normalizeVehicleVin(
  value: string | null | undefined,
): string | null {
  return normalizeVin(value);
}

/**
 * Rejects a non-empty VIN that is not 17 characters of the VIN charset (no I, O, Q); vehicles built before
 * 1981 may have 5 to 17.
 */
export function assertVehicleVin(
  value: string | null | undefined,
  year?: number | null,
): void {
  const vin = normalizeVin(value);
  if (vin !== null && !isAcceptedVehicleVin(vin, year)) {
    throw new BadRequestException({
      code: VEHICLE_VIN_INVALID_CODE,
      message:
        'vin must be 17 characters of A-Z (without I, O, Q) and 0-9 (5 to 17 before build year 1981)',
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
    pickerl_record_month_idx?: number | null;
    pickerl_forced_unknown?: boolean;
    pickerl_due_idx_legacy?: number | null;
    pickerl_due_idx_kfg42?: number | null;
    hu_au_due_idx?: number | null;
  },
>(vehicle: T) {
  const {
    identity_resolution_generation: identityResolutionGeneration,
    identity_resolution_token: identityResolutionToken,
    // AUT-1820: internal Pickerl due state, never part of a vehicle response.
    pickerl_record_month_idx: pickerlRecordMonthIdx,
    pickerl_forced_unknown: pickerlForcedUnknown,
    pickerl_due_idx_legacy: pickerlDueIdxLegacy,
    pickerl_due_idx_kfg42: pickerlDueIdxKfg42,
    // AUT-4309: `hu_au_applies` and the date are read by the due attach step, which drops them.
    hu_au_due_idx: huAuDueIdx,
    ...publicVehicle
  } = vehicle;
  void identityResolutionGeneration;
  void identityResolutionToken;
  void pickerlRecordMonthIdx;
  void pickerlForcedUnknown;
  void pickerlDueIdxLegacy;
  void pickerlDueIdxKfg42;
  void huAuDueIdx;
  return publicVehicle;
}

/**
 * Clears the identity-derived state. `make_brand_id` is not part of it: since AUT-2148 it also comes from
 * the free-text make via the brand master, which a plate or VIN change does not affect.
 */
export const VEHICLE_IDENTITY_RESET = {
  hsn: null,
  tsn: null,
  identity_keys: Prisma.JsonNull,
  identity_input_fingerprint: null,
  identity_resolved_at: null,
} satisfies Prisma.VehicleUpdateInput & Prisma.VehicleUncheckedUpdateInput;
