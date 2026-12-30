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

/** Between the front and the rear value of a set with a staggered fitment. */
const AXLE_SEPARATOR = ' · ';

/** The one value that applies to the axle of `position`, from a set-level descriptor. */
export function axleValue(
  value: string | null,
  position: CreateTyreWheelDto['position'],
): string | null {
  const [front, rear] = value?.split(AXLE_SEPARATOR) ?? [];
  const isRear = position === 'RL' || position === 'RR';
  return (isRear ? (rear ?? front) : front) ?? null;
}

/**
 * Set-level descriptors derived from a measurement: brand, model and size come
 * from the front axle (FL, else FR), followed by the rear axle (RL, else RR)
 * where it differs; dot_codes holds every distinct DOT.
 */
export function summarizeTyreSetWheels(
  wheels: readonly CreateTyreWheelDto[],
): TyreSetWheelSummary {
  const front =
    wheels.find((wheel) => wheel.position === 'FL') ??
    wheels.find((wheel) => wheel.position === 'FR');
  const rear =
    wheels.find((wheel) => wheel.position === 'RL') ??
    wheels.find((wheel) => wheel.position === 'RR');
  const axles = (field: 'brand' | 'model' | 'size') => {
    const ahead = text(front?.[field]);
    const behind = text(rear?.[field]);
    return ahead && behind && ahead !== behind
      ? `${ahead}${AXLE_SEPARATOR}${behind}`
      : ahead;
  };
  const brand = axles('brand');
  const model = axles('model');
  const dimension = axles('size');
  const dots = [
    ...new Set(
      wheels.map((wheel) => text(wheel.dot)).filter((dot) => dot !== undefined),
    ),
  ];
  return {
    ...(brand ? { brand } : {}),
    ...(model ? { model } : {}),
    ...(dimension ? { dimension } : {}),
    ...(dots.length > 0 ? { dot_codes: dots } : {}),
  };
}
