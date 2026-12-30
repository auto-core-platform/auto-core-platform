import { useState } from 'react'
import { useTyreBinOccupancy } from '@/api/tyre-storage'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

const LOOKUP_DEBOUNCE_MS = 300

type Input = {
  locationId: string
  binLabel: string
  excludeSetId?: string
  /** Umlagern: the moved set's own bin is never suggested. */
  movingSetId?: string
}

/** Comparison key of a bin, as the server builds it: "Z-1", "z-01" and "Z-01" are the same place. */
export const sameBinKey = (label: string | null | undefined) => (label ?? '').trim().toUpperCase().replace(/(?<!\d)0+(?=\d)/g, '')

const confirmationKey = (locationId: string, binLabel: string) => `${locationId}|${sameBinKey(binLabel)}`

/** Occupancy of the typed bin. An occupied bin blocks saving until the user confirms it for exactly this rack and bin. */
export function useBinOccupancyGate({ locationId, binLabel, excludeSetId, movingSetId }: Input) {
  const typed = binLabel.trim()
  const lookup = useDebouncedValue(typed, LOOKUP_DEBOUNCE_MS)
  const { data, isFetching } = useTyreBinOccupancy({ locationId, binLabel: lookup, excludeSetId, movingSetId })
  const [confirmedKey, setConfirmedKey] = useState('')
  const current = confirmationKey(locationId, typed)
  const occupants = locationId && typed && lookup === typed ? (data?.occupants ?? []) : []
  const confirmed = confirmedKey === current
  /** The check for the typed bin is still running: saving now could miss an occupied bin. */
  const pending = Boolean(locationId && typed && (lookup !== typed || isFetching))
  return {
    occupants,
    suggestion: locationId ? (data?.suggestedBinLabel ?? '') : '',
    confirmed,
    /** Sent with the save once "Trotzdem belegen" is ticked; without it the server asks. */
    confirmation: confirmed ? { confirmOccupiedBin: true as const } : {},
    setConfirmed: (next: boolean) => setConfirmedKey(next ? current : ''),
    pending,
    blocked: pending || (occupants.length > 0 && !confirmed),
  }
}

export type BinOccupancyGate = ReturnType<typeof useBinOccupancyGate>
