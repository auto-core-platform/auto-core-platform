import { UNKNOWN_VEHICLE_YEAR } from '../vehicle/vehicle-incomplete.util.js';

/** The stored model year of a planned value; an empty cell is the unknown year. */
export function toImportModelYear(value: unknown): number {
  return typeof value === 'number' ? value : UNKNOWN_VEHICLE_YEAR;
}

export function toImportFirstRegistrationDate(
  value: unknown,
): Date | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  return new Date(`${value}T00:00:00.000Z`);
}
