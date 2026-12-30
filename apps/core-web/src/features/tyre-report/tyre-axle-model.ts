import type { components } from '@/api/generated/openapi'

type Wheel = components['schemas']['CreateTyreWheelDto']
export type Season = Wheel['season']
type TreadField = 'treadInnerMm' | 'treadMiddleMm' | 'treadOuterMm'

export type WheelValues = Omit<Wheel, TreadField | 'season'> & Partial<Pick<Wheel, TreadField>>
export type TyreMeasurementValues = Omit<components['schemas']['CreateTyreMeasurementDto'], 'wheels'> & {
  season: Season | ''
  wheels: WheelValues[]
}

export const DETAIL_FIELDS = ['brand', 'model', 'size', 'dot', 'construction', 'winterMarking'] as const
export type DetailField = (typeof DETAIL_FIELDS)[number]

export const FRONT = [0, 1] as const
export const REAR = [2, 3] as const
export const SPARE_INDEX = 4

function sameDetails(a: WheelValues | undefined, b: WheelValues | undefined): boolean {
  if (!a || !b) return true
  return DETAIL_FIELDS.every((field) => a[field] === b[field])
}

export type AxleModes = { frontPerWheel: boolean; rearPerWheel: boolean; rearSeparate: boolean }

/** "Abweichend" and "Rad einzeln" are never stored: they follow from whether the wheel values differ. */
export function deriveAxleModes(wheels: WheelValues[]): AxleModes {
  const at = (position: WheelValues['position']) => wheels.find((wheel) => wheel.position === position)
  const [fl, fr, rl, rr] = [at('FL'), at('FR'), at('RL'), at('RR')]
  const rearPerWheel = !sameDetails(rl, rr)
  return {
    frontPerWheel: !sameDetails(fl, fr),
    rearPerWheel,
    rearSeparate: rearPerWheel || !sameDetails(fl, rl),
  }
}

/**
 * Indices that receive an edit made on `indices`. While the rear follows the front it takes the axle values, or the
 * left wheel's when the front is edited per wheel; a right-wheel override (e.g. one DOT) stays on that wheel.
 */
export function editTargets(indices: readonly number[], rearFollowsFront: boolean): number[] {
  if (!rearFollowsFront || !indices.includes(FRONT[0])) return [...indices]
  return [...indices, ...REAR]
}

/** Winter rules apply to every season except SUMMER (same as the API evaluation). */
export function isWinterSeason(season: Season | ''): boolean {
  return season === 'WINTER' || season === 'ALL_SEASON'
}

export type TreadWarning = 'tooHigh' | 'belowLegal' | 'winter'

export function lowestTread(values: Array<number | undefined>): number | null {
  const entered = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  return entered.length > 0 ? Math.min(...entered) : null
}

/** Warnings use the lowest of the entered points (KDV 1967 § 4 Abs 4). */
export function treadWarning(lowest: number | null, season: Season | ''): TreadWarning | null {
  if (lowest === null) return null
  if (lowest > 12) return 'tooHigh'
  if (lowest < 1.6) return 'belowLegal'
  if (lowest < 4 && isWinterSeason(season)) return 'winter'
  return null
}
