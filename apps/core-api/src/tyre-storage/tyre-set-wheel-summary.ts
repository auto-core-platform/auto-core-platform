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

/** The set-level descriptor of two axles: one value, or both where they differ. */
function joinAxleValues(front?: string, rear?: string): string | undefined {
  return front && rear && front !== rear
    ? `${front}${AXLE_SEPARATOR}${rear}`
    : (front ?? rear);
}

/** What a request says about one descriptor, per axle. */
export type SentAxleValues = { front?: string; rear?: string };

/**
 * The descriptor after an update that may name one axle only: the other axle keeps its stored value.
 * Undefined when neither axle is sent, so the set stays as it is.
 */
export function mergeAxleValues(
  sent: SentAxleValues,
  stored: string | null,
): string | undefined {
  if (sent.front === undefined && sent.rear === undefined) {
    return undefined;
  }
  return joinAxleValues(
    sent.front ?? axleValue(stored, 'FL') ?? undefined,
    sent.rear ?? axleValue(stored, 'RL') ?? undefined,
  );
}

/**
 * Set-level descriptors derived from a measurement: brand, model and size come
 * from the front axle (FL, else FR), followed by the rear axle (RL, else RR)
 * where it differs; a rear pair has the rear value only. dot_codes holds every
 * distinct DOT.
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
    if (!front) return behind;
    return ahead && joinAxleValues(ahead, behind);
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
