import { flushSync } from 'react-dom'
import { hasInvalidDateText, reportInvalidDateField } from '@/components/ui/date-guard'
import { useEffect, useState, type FormEvent, type RefObject } from 'react'
import { useCustomer } from '@/api/customers'
import type { components } from '@/api/generated/openapi'
import { useLocations } from '@/api/locations'
import { useTyreSetsByVehicle, useTyreStorageSettings, type TyreSet } from '@/api/tyre-storage'
import type { NormalizedCustomer } from '@/api/types'
import {
  EINLAGERN_STEPS,
  firstInvalidStep,
  pickPrefillMeasurement,
  pickSameSeasonSets,
  type EinlagernDraft,
  type EinlagernStep,
} from './tyre-einlagern-model'
import { useBinOccupancyGate } from './use-bin-occupancy-gate'
import { useEinlagernAutofill, type EinlagernOrder } from './use-einlagern-flow'
import { useOrderBinPrefill } from './use-order-bin-prefill'

type CustomerWithVehicles = NormalizedCustomer & { vehicles?: components['schemas']['VehicleSummaryDto'][] }

type DataInput = {
  existing: TyreSet | null | undefined
  customerId: string | null | undefined
  draft: EinlagernDraft
  hydrate: (patch: Partial<EinlagernDraft>) => void
  /** Set when the dialog was opened from a work order: rack and bin are prefilled too. */
  order?: EinlagernOrder
}

/** Measurement prefill and same-season sets, both derived from the vehicle's sets. */
function useVehicleSetHints(existing: TyreSet | null | undefined, draft: EinlagernDraft) {
  const vehicleSets = useTyreSetsByVehicle(draft.vehicleId || undefined).data?.data ?? []
  return {
    prefill: existing?.latestMeasurement ?? pickPrefillMeasurement(vehicleSets, draft.season, existing?.id),
    sameSeasonSets: existing ? [] : pickSameSeasonSets(vehicleSets, draft.season),
  }
}

/** Customer vehicles, racks, swap settings and the prefill measurement; also runs the one-time autofill. */
export function useEinlagernData({ existing, customerId, draft, hydrate, order }: DataInput) {
  const presetCustomer = useCustomer<CustomerWithVehicles>(existing ? '' : (customerId ?? '')).data
  const selectedCustomer = useCustomer<CustomerWithVehicles>(existing ? '' : (draft.customer?.id ?? '')).data
  const vehicles = selectedCustomer?.vehicles ?? []
  const { data: locations } = useLocations()
  const storageLocations = (locations ?? []).filter((location) => location.type === 'customer_storage')
  const settings = useTyreStorageSettings().data
  useEinlagernAutofill({ draft, hydrate, existing, presetCustomer, vehicles, settings, locations: storageLocations })
  useOrderBinPrefill({ enabled: Boolean(order), draft, hydrate, locations: storageLocations })
  const { prefill, sameSeasonSets } = useVehicleSetHints(existing, draft)
  return { vehicles, storageLocations, prefill, sameSeasonSets }
}

/** Phone steps, the required-field gate of a save attempt and the focus jump to the first missing field. */
export function useEinlagernSteps(existing: TyreSet | null | undefined, draft: EinlagernDraft, needsConfirm = false, binBlocked = false) {
  const steps = existing ? EINLAGERN_STEPS.filter((id) => id !== 'set') : EINLAGERN_STEPS
  const [step, setStep] = useState<EinlagernStep>(steps[0])
  const [showErrors, setShowErrors] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const invalidStep = firstInvalidStep(draft, Boolean(existing), needsConfirm, binBlocked)

  const goToStep = (next: EinlagernStep) => {
    setStep(next)
    document.getElementById(`einlagern-section-${next}`)?.scrollIntoView?.({ block: 'start' })
  }
  /** Runs `submit` when every required field is set; otherwise shows the errors on the first step that misses one. */
  const guardSubmit = (event: FormEvent<HTMLFormElement>, submit: (event: FormEvent<HTMLFormElement>) => void) => {
    const form = event.currentTarget
    if (invalidStep) {
      event.preventDefault()
      setShowErrors(true)
      setStep(invalidStep)
      setFocusTick((tick) => tick + 1)
    } else if (hasInvalidDateText(form)) {
      // The form has `noValidate`: without this the suggested swap date would be sent for the invalid text.
      event.preventDefault()
      flushSync(() => setStep('set'))
      reportInvalidDateField(form)
    } else {
      submit(event)
    }
  }
  return { steps, step, setStep, showErrors, focusTick, goToStep, guardSubmit, invalidStep }
}

export function useFocusFirstInvalid(form: RefObject<HTMLFormElement | null>, focusTick: number) {
  useEffect(() => {
    if (focusTick > 0) form.current?.querySelector<HTMLElement>('[data-invalid="true"] :is(button, select, input)')?.focus()
  }, [focusTick, form])
}

/** Closing with edits asks first; closing an untouched flow does not. */
export function useDiscardGuard(touched: boolean, onClose: () => void) {
  const [discardOpen, setDiscardOpen] = useState(false)
  const [measurementDirty, setMeasurementDirty] = useState(false)
  const requestClose = () => {
    if (touched || measurementDirty) setDiscardOpen(true)
    else onClose()
  }
  return {
    discardOpen,
    keepEditing: () => setDiscardOpen(false),
    requestClose,
    onMeasurementState: (state: { isDirty: boolean }) => setMeasurementDirty(state.isDirty),
  }
}

/** Bin occupancy gate and step guard together: an occupied bin or a pending check blocks the save. */
export function useEinlagernGuards(existing: TyreSet | null | undefined, draft: EinlagernDraft, sameSeasonSets: TyreSet[]) {
  const bin = useBinOccupancyGate({ locationId: draft.locationId, binLabel: draft.binLabel, excludeSetId: existing?.id })
  const steps = useEinlagernSteps(existing, draft, sameSeasonSets.some((set) => set.status === 'IN_STORAGE'), bin.blocked)
  return { bin, ...steps }
}
