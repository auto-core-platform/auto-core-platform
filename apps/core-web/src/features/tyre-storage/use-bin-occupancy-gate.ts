import { useState } from 'react'
import { useTyreBinOccupancy } from '@/api/tyre-storage'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

const LOOKUP_DEBOUNCE_MS = 300

type Input = { locationId: string; binLabel: string; excludeSetId?: string }

const binKey = (locationId: string, binLabel: string) => `${locationId}|${binLabel.trim().toUpperCase()}`

/** Occupancy of the typed bin. An occupied bin blocks saving until the user confirms it for exactly this rack and bin. */
export function useBinOccupancyGate({ locationId, binLabel, excludeSetId }: Input) {
  const typed = binLabel.trim()
  const lookup = useDebouncedValue(typed, LOOKUP_DEBOUNCE_MS)
  const { data } = useTyreBinOccupancy({ locationId, binLabel: lookup, excludeSetId })
  const [confirmedKey, setConfirmedKey] = useState('')
  const current = binKey(locationId, typed)
  const occupants = locationId && typed && lookup === typed ? (data?.occupants ?? []) : []
  const confirmed = confirmedKey === current
  return {
    occupants,
    suggestion: locationId ? (data?.suggestedBinLabel ?? '') : '',
    confirmed,
    setConfirmed: (next: boolean) => setConfirmedKey(next ? current : ''),
    blocked: occupants.length > 0 && !confirmed,
  }
}

export type BinOccupancyGate = ReturnType<typeof useBinOccupancyGate>
