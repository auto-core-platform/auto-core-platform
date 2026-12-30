import { useEffect, useRef, useState } from 'react'
import type { components } from '@/api/generated/openapi'
import type { TyreSet } from '@/api/tyre-storage'
import { useTyreMeasurementForm } from '@/features/tyre-report/TyreMeasurementForm'
import { pickPrefillMeasurement } from './tyre-einlagern-model'
import { useEinlagernMeasurementSync } from './use-einlagern-measurement-sync'
import { useEinlagernPhotos } from './use-einlagern-photos'
import type { SwapDraft } from './tyre-swap-model'

type Prefill = components['schemas']['TyreMeasurementResponseDto'] | undefined

/**
 * Another incoming set, or another measurement to prefill from, replaces brand, model, size, DOT, weight class and the
 * axle layout. Typed tread values stay with the wheels.
 */
function useFormFollowsIncoming(applyPrefill: (source: Prefill) => void, incomingId: string, prefill: Prefill) {
  const source = `${incomingId}:${prefill?.measuredAt ?? ''}`
  const shown = useRef(`${incomingId}:`)
  useEffect(() => {
    if (shown.current === source) return
    shown.current = source
    applyPrefill(prefill)
  }, [applyPrefill, source, prefill])
}

type Input = {
  draft: SwapDraft
  sets: readonly TyreSet[]
  incoming: TyreSet | undefined
  pending: boolean
  submitLabel: string
  blockedReason: string | null
  onSave: (measurement: components['schemas']['CreateTyreMeasurementDto']) => Promise<void>
}

/** Measurement of the removed wheels: the Einlagern building blocks, optional per swap. */
export function useTyreSwapMeasurement({ draft, sets, incoming, pending, submitLabel, blockedReason, onSave }: Input) {
  const [measure, setMeasure] = useState(true)
  const season = incoming?.season ?? draft.season
  const prefill = incoming?.latestMeasurement ?? pickPrefillMeasurement(sets, season, incoming?.id)
  const photos = useEinlagernPhotos()
  const measurement = useTyreMeasurementForm({
    onSave,
    seasonRecord: incoming?.latestMeasurement ?? undefined,
    seasonAskedElsewhere: true,
    hideDiscard: true,
    disabled: pending,
    submitLabel,
    submitBlockedReason: blockedReason,
    onPhoto: photos.onPhoto,
    mediaUrls: photos.mediaUrls,
  })
  useFormFollowsIncoming(measurement.applyPrefill, draft.incomingId, prefill)
  /** Season only: the prefill is applied above, together with the axle layout. */
  useEinlagernMeasurementSync(measurement.form, season, undefined)
  return { measurement, measure, setMeasure, lastMeasuredAt: incoming?.latestMeasurement?.measuredAt }
}
