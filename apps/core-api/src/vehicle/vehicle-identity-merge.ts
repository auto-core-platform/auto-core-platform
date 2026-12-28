import type { VehicleIdentityProviderResult } from './vehicle-identity.provider.js';
import type { VehicleMakeKey } from './vehicle-make-brand.js';

export const VEHICLE_IDENTITY_FIELDS = [
  'make',
  'model',
  'year',
  'engine_code',
  'fuel_type',
  'power_kw',
  'hsn',
  'tsn',
] as const;

export type VehicleIdentityField = (typeof VEHICLE_IDENTITY_FIELDS)[number];

type FieldValue = string | number;

export type VehicleIdentityValues = Record<
  VehicleIdentityField,
  FieldValue | null
>;

export interface VehicleIdentityDifference {
  field: VehicleIdentityField;
  current: FieldValue;
  suggested: FieldValue;
}

export interface VehicleIdentityMerge {
  /** Empty fields of the car that the provider can fill. */
  fill: Partial<Pick<VehicleIdentityProviderResult, VehicleIdentityField>>;
  /** Filled fields where the provider says something else; the user decides. */
  differences: VehicleIdentityDifference[];
}

/** Text is empty when blank; year and power are empty when not positive. */
function isEmpty(value: FieldValue | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === 'number' ? value <= 0 : value.trim() === '';
}

function sameValue(
  field: VehicleIdentityField,
  current: FieldValue,
  suggested: FieldValue,
  makeKey: VehicleMakeKey,
): boolean {
  if (field === 'make') {
    return makeKey(String(current)) === makeKey(String(suggested));
  }
  return (
    String(current).trim().toUpperCase() ===
    String(suggested).trim().toUpperCase()
  );
}

/** A lookup fills empty fields and reports the rest; it never replaces or empties a filled field. */
export function mergeVehicleIdentity(
  current: VehicleIdentityValues,
  provided: VehicleIdentityProviderResult,
  makeKey: VehicleMakeKey,
): VehicleIdentityMerge {
  const merge: VehicleIdentityMerge = { fill: {}, differences: [] };
  for (const field of VEHICLE_IDENTITY_FIELDS) {
    const suggested = provided[field];
    if (suggested === undefined || isEmpty(suggested)) continue;
    const value = current[field];
    if (value === null || isEmpty(value)) {
      Object.assign(merge.fill, { [field]: suggested });
    } else if (!sameValue(field, value, suggested, makeKey)) {
      merge.differences.push({ field, current: value, suggested });
    }
  }
  return merge;
}
