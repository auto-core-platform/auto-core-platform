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
 * from the front axle (FL, else FR), for a rear pair from RL, else RR;
 * dot_codes holds every distinct DOT.
 */
export function summarizeTyreSetWheels(
  wheels: readonly CreateTyreWheelDto[],
): TyreSetWheelSummary {
  const source = ['FL', 'FR', 'RL', 'RR']
    .map((position) => wheels.find((wheel) => wheel.position === position))
    .find((wheel) => wheel !== undefined);
  const dots = [
    ...new Set(
      wheels.map((wheel) => text(wheel.dot)).filter((dot) => dot !== undefined),
    ),
  ];
  return {
    ...(text(source?.brand) ? { brand: text(source?.brand) } : {}),
    ...(text(source?.model) ? { model: text(source?.model) } : {}),
    ...(text(source?.size) ? { dimension: text(source?.size) } : {}),
    ...(dots.length > 0 ? { dot_codes: dots } : {}),
  };
}
