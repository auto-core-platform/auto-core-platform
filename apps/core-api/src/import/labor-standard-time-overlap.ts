import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';

/** The fields that decide which vehicles a fitment time matches. */
export type StandardTimeQualifier = {
  make: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_code: string | null;
};

export const LABOR_FITMENT_OVERLAP_ISSUE = {
  code: IMPORT_ERROR_CODES.LABOR_FITMENT_OVERLAP,
  message:
    'Years overlap another standard time of this operation, model and engine',
  field: 'year_from',
};

const lower = (value: string | null) => value?.trim().toLowerCase() || null;

/**
 * True when one vehicle could match both times of one operation: same make and
 * model, intersecting year ranges, and the same engine or one without engine.
 */
export function standardTimesOverlap(
  a: StandardTimeQualifier,
  b: StandardTimeQualifier,
): boolean {
  const engines = [lower(a.engine_code), lower(b.engine_code)];
  return (
    normalizeVehicleMakeAlias(a.make) === normalizeVehicleMakeAlias(b.make) &&
    lower(a.model) === lower(b.model) &&
    (engines.includes(null) || engines[0] === engines[1]) &&
    (a.year_from ?? -Infinity) <= (b.year_to ?? Infinity) &&
    (b.year_from ?? -Infinity) <= (a.year_to ?? Infinity)
  );
}
