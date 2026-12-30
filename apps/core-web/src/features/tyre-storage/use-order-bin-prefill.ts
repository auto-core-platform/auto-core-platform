import { useEffect, useRef } from 'react'
import { useTyreBinOccupancy } from '@/api/tyre-storage'
import type { EinlagernDraft } from './tyre-einlagern-model'

type Input = {
  /** Only when the dialog was opened from a work order. */
  enabled: boolean
  draft: EinlagernDraft
  hydrate: (patch: Partial<EinlagernDraft>) => void
  locations: readonly { id: string }[]
}

/** The only rack and the next free bin of the chosen rack are filled in; a bin the user changed stays. */
export function useOrderBinPrefill({ enabled, draft, hydrate, locations }: Input) {
  const rackId = enabled ? draft.locationId : ''
  const { data } = useTyreBinOccupancy({ locationId: rackId, binLabel: '' })
  const suggestion = rackId ? (data?.suggestedBinLabel ?? '') : ''
  const filled = useRef('')

  useEffect(() => {
    if (enabled && !draft.locationId && locations.length === 1) hydrate({ locationId: locations[0].id })
  }, [enabled, draft.locationId, locations, hydrate])

  useEffect(() => {
    if (!enabled || draft.binLabel !== filled.current || suggestion === filled.current) return
    filled.current = suggestion
    hydrate({ binLabel: suggestion })
  }, [enabled, draft.binLabel, suggestion, hydrate])
}
