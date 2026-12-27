import { foldSearchText } from '../search/phonetic.js';

// Explicit set (not \s) so the SQL of the AUT-662 and AUT-3640 migrations can mirror it exactly. Besides the hyphen
// every dash counts: plates copied from an e-mail often carry an en dash.
export const PLATE_SEPARATORS =
  /[ \t\n\r\f\v\u00a0\ufeff.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d-]+/g;
const DASHES = /[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g;

/** Every dash becomes the hyphen, as `unaccent` stores it in the folded search keys ("T–Roc" -> "T-Roc"). */
export function unifyDashes(value: string): string {
  return value.replace(DASHES, '-');
}

/** Shared by vehicle import and global search: spaces, dashes and dots are dropped, letters upper-cased. */
export function normalizePlate(
  value: string | null | undefined,
): string | null {
  const normalized = value?.replace(PLATE_SEPARATORS, '').toUpperCase() ?? '';
  return normalized.length > 0 ? normalized : null;
}

/**
 * Comparison form of a plate for search and duplicate checks: `normalizePlate` plus accents and umlauts removed
 * ("GÜ-123AB", "GUE 123AB" and "GU123AB" are equal). Same as `vehicles.plate_search_key`.
 */
export function plateSearchKey(
  value: string | null | undefined,
): string | null {
  const normalized = normalizePlate(value);
  return normalized ? foldSearchText(normalized) : null;
}

/** Stored form of a plate: trimmed, inner whitespace collapsed, upper-cased ("w  777 ua" -> "W 777 UA"). */
export function formatPlate<T extends string | null | undefined>(value: T): T {
  if (typeof value !== 'string') {
    return value;
  }
  return value.replace(/\s+/g, ' ').trim().toUpperCase() as T;
}

/** Like `formatPlate`, but an empty result is null. */
export function formatPlateOrNull(
  value: string | null | undefined,
): string | null {
  return formatPlate(value) || null;
}

/**
 * Every vehicle write that sets `plate` runs its data through this: the plate is stored in canonical form and
 * `plate_normalized` (the search column) cannot drift. Data that does not write the plate is returned as is.
 */
export function withPlateNormalized<T extends { plate?: unknown }>(
  data: T,
): T & { plate_normalized?: string | null } {
  const { plate } = data;
  if (plate === undefined) {
    return data;
  }
  const isSetOp = plate !== null && typeof plate === 'object' && 'set' in plate;
  const value = isSetOp ? plate.set : plate;
  const formatted =
    typeof value === 'string' ? formatPlate(value) || null : value;
  return {
    ...data,
    plate: isSetOp ? { ...plate, set: formatted } : formatted,
    plate_normalized: normalizePlate(typeof value === 'string' ? value : null),
  };
}
