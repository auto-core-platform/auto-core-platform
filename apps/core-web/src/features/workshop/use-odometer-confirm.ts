import { useState } from 'react'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import { odometerWarning, type LastKnownOdometer, type OdometerWarning } from './odometer-plausibility'

/** Plausibility warning for the typed odometer; a warned value needs one explicit confirmation before it is saved. */
export function useOdometerConfirm(rawOdometer: unknown, last: LastKnownOdometer | undefined) {
  const value = parseOdometer(String(rawOdometer ?? '')).value
  const warning: OdometerWarning | null = odometerWarning(value, last, new Date())
  const [confirmedValue, setConfirmedValue] = useState<number | null>(null)
  const needsConfirm = warning !== null && confirmedValue !== value
  return { warning, needsConfirm, confirm: () => setConfirmedValue(value ?? null) }
}
