import { createHash } from 'node:crypto';
import { normalizePlate as normalizeVehiclePlate } from '../vehicle/vehicle-plate.util.js';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The vehicle plate key (ADR-0041 §6.4) as a string: a request compares its `plate_normalized` with the one of
 * `vehicles`, so both must drop the same separators.
 */
export function normalizePlate(plate: string): string {
  return normalizeVehiclePlate(plate) ?? '';
}

/** Same key, same payload: the hash is over the fields that decide the outcome of a verify call. */
export function hashVerifyPayload(input: {
  requestId: string;
  code: string;
  slotStartAt: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.requestId,
        input.code,
        new Date(input.slotStartAt).toISOString(),
      ]),
    )
    .digest('hex');
}
