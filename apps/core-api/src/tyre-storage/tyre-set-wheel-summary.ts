import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';

const AXLE_POSITIONS = ['FL', 'FR', 'RL', 'RR'];

/**
 * Sizes to check in the rack: both axle sizes of a mixed set (front first), else
 * the set's own dimension, else the measured size. The spare does not count.
 */
export function tyreSetSizes(
  dimension: string | null,
  wheels: ReadonlyArray<{ position: string; size: string | null }>,
): string[] {
  const measured = new Map<string, string>();
  for (const position of AXLE_POSITIONS) {
    const size = text(wheels.find((w) => w.position === position)?.size);
    const key = size?.replace(/\s+/g, '').toUpperCase();
    if (size && key && !measured.has(key)) measured.set(key, size);
  }
  if (measured.size > 1) return [...measured.values()];
  const single = text(dimension) ?? [...measured.values()][0];
  return single ? [single] : [];
}

export type TyreSetWheelSummary = {
  brand?: string;
  model?: string;
  dimension?: string;
  dot_codes?: string[];
};

function text(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Set-level descriptors derived from a measurement: brand, model and size come
 * from the front axle (FL, else FR); dot_codes holds every distinct DOT.
 */
export function summarizeTyreSetWheels(
  wheels: readonly CreateTyreWheelDto[],
): TyreSetWheelSummary {
  const front =
    wheels.find((wheel) => wheel.position === 'FL') ??
    wheels.find((wheel) => wheel.position === 'FR');
  const dots = [
    ...new Set(
      wheels.map((wheel) => text(wheel.dot)).filter((dot) => dot !== undefined),
    ),
  ];
  return {
    ...(text(front?.brand) ? { brand: text(front?.brand) } : {}),
    ...(text(front?.model) ? { model: text(front?.model) } : {}),
    ...(text(front?.size) ? { dimension: text(front?.size) } : {}),
    ...(dots.length > 0 ? { dot_codes: dots } : {}),
  };
}
