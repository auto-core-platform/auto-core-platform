import type { components } from '@/api/generated/openapi'

export type WheelPosition = components['schemas']['CreateTyreWheelDto']['position']
export type WheelCount = 2 | 4 | 5
export type WheelAxle = 'front' | 'rear'

export const WHEEL_COUNTS: readonly WheelCount[] = [2, 4, 5]
export const WHEEL_ORDER: readonly WheelPosition[] = ['FL', 'FR', 'RL', 'RR', 'SPARE']

const FRONT_POSITIONS: readonly WheelPosition[] = ['FL', 'FR']
const REAR_POSITIONS: readonly WheelPosition[] = ['RL', 'RR']

/** The wheels of a choice; `axle` only matters for two wheels. */
export function layoutPositions(count: WheelCount, axle: WheelAxle = 'front'): WheelPosition[] {
  if (count === 2) return [...(axle === 'rear' ? REAR_POSITIONS : FRONT_POSITIONS)]
  return WHEEL_ORDER.slice(0, count)
}

export function layoutAxle(positions: readonly WheelPosition[]): WheelAxle {
  return positions.includes('FL') ? 'front' : 'rear'
}

/** Where the wheels of each axle sit in the form's wheel list. */
export function axleIndices(positions: readonly WheelPosition[]) {
  const of = (wanted: readonly WheelPosition[]) => positions.flatMap((position, index) => (wanted.includes(position) ? [index] : []))
  return { front: of(FRONT_POSITIONS), rear: of(REAR_POSITIONS), spare: of(['SPARE']) }
}

/** What a stored set starts with: its own count and, for two wheels, the axle measured last; otherwise four. */
export function storedLayout(
  tyreCount: number | undefined,
  measurement?: components['schemas']['TyreMeasurementResponseDto'] | null,
): WheelPosition[] {
  const count = WHEEL_COUNTS.find((choice) => choice === tyreCount) ?? 4
  const rearOnly = measurement?.wheels.every((wheel) => REAR_POSITIONS.includes(wheel.position))
  return layoutPositions(count, rearOnly ? 'rear' : 'front')
}
