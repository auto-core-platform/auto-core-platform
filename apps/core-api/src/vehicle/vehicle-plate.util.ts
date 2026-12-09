// Explicit set (not \s) so the SQL backfill in the AUT-662 migration can mirror it exactly.
const PLATE_SEPARATORS = /[ \t\n\r\f\v\u00a0\ufeff.-]+/g;

/** Shared by vehicle import and global search: spaces, hyphens and dots are dropped, letters upper-cased. */
export function normalizePlate(
  value: string | null | undefined,
): string | null {
  const normalized = value?.replace(PLATE_SEPARATORS, '').toUpperCase() ?? '';
  return normalized.length > 0 ? normalized : null;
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
