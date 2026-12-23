import { useEffect, useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import type { TyreSet } from '@/api/tyre-storage'
import { useTyreMeasurementForm } from '@/features/tyre-report/TyreMeasurementForm'
import type { TyreMeasurementValues } from '@/features/tyre-report/tyre-axle-model'
import { pickPrefillMeasurement } from './tyre-einlagern-model'
import { fillWheelDetails, useEinlagernMeasurementSync } from './use-einlagern-measurement-sync'
import { useEinlagernPhotos } from './use-einlagern-photos'
import type { SwapDraft } from './tyre-swap-model'

type Prefill = components['schemas']['TyreMeasurementResponseDto'] | undefined

/** Another incoming set brings its own brand, model, size and DOT; typed tread values stay with the wheels. */
function useDetailsFollowIncoming(form: UseFormReturn<TyreMeasurementValues>, incomingId: string, prefill: Prefill) {
  const shownFor = useRef(incomingId)
  useEffect(() => {
    if (shownFor.current === incomingId) return
    shownFor.current = incomingId
    fillWheelDetails(form, prefill)
  }, [form, incomingId, prefill])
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
    seasonAskedElsewhere: true,
    hideDiscard: true,
    disabled: pending,
    submitLabel,
    submitBlockedReason: blockedReason,
    onPhoto: photos.onPhoto,
    mediaUrls: photos.mediaUrls,
  })
  useDetailsFollowIncoming(measurement.form, draft.incomingId, prefill)
  useEinlagernMeasurementSync(measurement.form, season, prefill)
  return { measurement, measure, setMeasure, lastMeasuredAt: incoming?.latestMeasurement?.measuredAt }
}
