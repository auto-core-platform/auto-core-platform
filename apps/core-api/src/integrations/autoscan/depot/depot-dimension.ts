/** A tyre dimension as the set stores it: `Width/WidthHeightRatio RDiameter LoadCapacitySpeedIndex`. */
export type TyreDimension = {
  width: number;
  ratio: number;
  diameter: number;
  loadCapacity: number | null;
  speedIndex: string | null;
};

const DIMENSION =
  /^\s*(\d{3})\s*\/\s*(\d{2,3})\s*(?:Z?R|-)?\s*(\d{2})(?:\s*(\d{2,3})\s*([A-Za-z]{1,2}))?\s*$/i;

/** Reads a stored dimension, e.g. `205/55 R16 91V`; null when it does not follow the pattern. */
export function parseTyreDimension(
  value: string | null | undefined,
): TyreDimension | null {
  const match = value ? DIMENSION.exec(value) : null;
  if (!match) {
    return null;
  }
  return {
    width: Number(match[1]),
    ratio: Number(match[2]),
    diameter: Number(match[3]),
    loadCapacity: match[4] ? Number(match[4]) : null,
    speedIndex: match[5] ? match[5].toUpperCase() : null,
  };
}

export function formatTyreDimension(dimension: TyreDimension): string {
  const base = `${dimension.width}/${dimension.ratio} R${dimension.diameter}`;
  const load = dimension.loadCapacity ? String(dimension.loadCapacity) : '';
  const suffix = `${load}${dimension.speedIndex ?? ''}`;
  return suffix ? `${base} ${suffix}` : base;
}
