/** More than this many km per day since the last reading is not plausible for a workshop vehicle. */
export const MAX_PLAUSIBLE_KM_PER_DAY = 1000

export type OdometerWarning = 'lower' | 'jump' | 'zero'

export interface LastKnownOdometer {
  odometer: number | null
  recordedAt: string | null
}

const DAY_MS = 86_400_000

/** A warning (never a block) for 0 km (AUT-3912), a reading below the last one or a jump beyond the plausible daily distance. */
export function odometerWarning(value: number | undefined, last: LastKnownOdometer | undefined, now: Date): OdometerWarning | null {
  if (value === 0) return 'zero'
  if (value === undefined || last?.odometer == null) return null
  if (value < last.odometer) return 'lower'
  if (!last.recordedAt) return null
  const days = Math.max(1, Math.ceil((now.getTime() - new Date(last.recordedAt).getTime()) / DAY_MS))
  return value - last.odometer > days * MAX_PLAUSIBLE_KM_PER_DAY ? 'jump' : null
}
