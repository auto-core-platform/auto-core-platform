import { useState } from 'react'
import { useLastKnownOdometer } from '@/api/workshop'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import { odometerWarning } from './odometer-plausibility'

/** Plausibility warning for the typed odometer; a warned value needs one explicit confirmation before it is saved. */
export function useOdometerConfirm(rawOdometer: string, vehicleId: string) {
  const { data: last, isLoading } = useLastKnownOdometer(vehicleId)
  const value = parseOdometer(rawOdometer).value
  const warning = odometerWarning(value, last, new Date())
  const [confirmation, setConfirmation] = useState<{ vehicleId: string; value: number | undefined } | null>(null)
  const confirmed = confirmation?.vehicleId === vehicleId && confirmation.value === value
  const needsConfirm = warning !== null && !confirmed

  function confirmIfNeeded() {
    if (!needsConfirm) return false
    setConfirmation({ vehicleId, value })
    return true
  }

  return { last, isLoading, warning, confirmed, needsConfirm, confirmIfNeeded, reset: () => setConfirmation(null) }
}
