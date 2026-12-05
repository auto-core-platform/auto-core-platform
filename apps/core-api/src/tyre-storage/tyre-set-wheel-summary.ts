import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';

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
