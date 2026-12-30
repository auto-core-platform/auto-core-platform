import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { normalizeApiError } from '@/api/api-error'
import type { components } from '@/api/generated/openapi'
import type { StorageLocation } from '@/api/locations'
import { tyreStorageKeys, useCreateTyreSet, useTyreSetAction, type TyreSet } from '@/api/tyre-storage'
import type { Customer } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { orderOdometerText } from './odometer-input'
import { useStorageFeeChoice } from './StorageFeeOption'
import type { BinOccupancyGate } from './use-bin-occupancy-gate'
import { useOtherSetConfirm } from './use-other-set-confirm'
import {
  buildCheckInBody,
  buildCreateBody,
  newIdempotencyKey,
  seasonToStore,
  readLastLocationId,
  seasonLabelKey,
  suggestLabel,
  suggestPlannedSwapOn,
  writeLastLocationId,
  type EinlagernDraft,
} from './tyre-einlagern-model'

type Measurement = components['schemas']['CreateTyreMeasurementDto']
type SwapSettings = Parameters<typeof suggestPlannedSwapOn>[1]

/** The work order the dialog was opened from: preselected with its km, and the season by the time of year. */
export type EinlagernOrder = { id: string; vehicleId: string; odometer?: number | null }

function orderDefaults(order: EinlagernOrder | undefined) {
  if (!order) return { season: '' as const, workshopOrderId: '', odometer: '' }
  return { season: seasonToStore(), workshopOrderId: order.id, odometer: orderOdometerText(order, false) }
}

export function initialDraft(existing: TyreSet | null | undefined, vehicleId: string | null | undefined, order?: EinlagernOrder): EinlagernDraft {
  const defaults = orderDefaults(order)
  return {
    customer: null,
    vehicleId: vehicleId ?? existing?.vehicleId ?? '',
    label: existing?.label ?? '',
    labelEdited: Boolean(existing),
    season: existing?.season ?? defaults.season,
    plannedSwapOn: existing?.plannedSwapOn ?? '',
    plannedSwapEdited: Boolean(existing),
    locationId: existing?.locationId ?? '',
    binLabel: existing?.binLabel ?? '',
    rimType: '',
    workshopOrderId: defaults.workshopOrderId,
    odometer: defaults.odometer,
    odometerEdited: false,
    billStorageFee: true,
    duplicateConfirmed: false,
  }
}

/** Another vehicle than the order's: the preset order and its km no longer fit. */
function leftOrder(current: EinlagernDraft, patch: Partial<EinlagernDraft>, order: EinlagernOrder | undefined): Partial<EinlagernDraft> {
  if (!order || patch.vehicleId === undefined || patch.vehicleId === order.vehicleId) return {}
  if (current.workshopOrderId !== order.id) return {}
  return { workshopOrderId: '', odometer: current.odometerEdited ? current.odometer : '' }
}

/** `update` is a user edit (marks the flow dirty); `hydrate` is a prefill that must not trigger the discard dialog. */
export function useEinlagernDraft(existing: TyreSet | null | undefined, vehicleId: string | null | undefined, order?: EinlagernOrder) {
  const [draft, setDraft] = useState(() => initialDraft(existing, vehicleId, order))
  const [touched, setTouched] = useState(false)
  const update = useCallback((patch: Partial<EinlagernDraft>) => {
    setTouched(true)
    setDraft((current) => ({ ...current, ...patch, ...leftOrder(current, patch, order) }))
  }, [order])
  const hydrate = useCallback((patch: Partial<EinlagernDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
  }, [])
  return { draft, update, hydrate, touched }
}

type VehicleOption = { id: string; plate?: string | null }

type AutofillInput = {
  draft: EinlagernDraft
  hydrate: (patch: Partial<EinlagernDraft>) => void
  existing: TyreSet | null | undefined
  presetCustomer: Customer | undefined
  vehicles: VehicleOption[]
  settings: SwapSettings
  locations: StorageLocation[]
}

/** Customer, single vehicle, suggested name, planned swap and the rack are prefilled once; edits are never overwritten. */
export function useEinlagernAutofill({ draft, hydrate, existing, presetCustomer, vehicles, settings, locations }: AutofillInput) {
  const { t } = useTranslation('inventory')
  const rackDone = useRef(false)

  useEffect(() => {
    if (presetCustomer && !draft.customer) hydrate({ customer: presetCustomer })
  }, [presetCustomer, draft.customer, hydrate])

  useEffect(() => {
    if (!draft.vehicleId && vehicles.length === 1) hydrate({ vehicleId: vehicles[0].id })
  }, [draft.vehicleId, vehicles, hydrate])

  const plate = vehicles.find((vehicle) => vehicle.id === draft.vehicleId)?.plate ?? existing?.vehiclePlate
  const suggestedLabel = draft.season ? suggestLabel(t(seasonLabelKey(draft.season)), plate) : ''
  useEffect(() => {
    if (!draft.labelEdited && suggestedLabel !== draft.label) hydrate({ label: suggestedLabel })
  }, [draft.labelEdited, draft.label, suggestedLabel, hydrate])

  const suggestedSwap = suggestPlannedSwapOn(draft.season, settings)
  useEffect(() => {
    if (!draft.plannedSwapEdited && suggestedSwap !== draft.plannedSwapOn) hydrate({ plannedSwapOn: suggestedSwap })
  }, [draft.plannedSwapEdited, draft.plannedSwapOn, suggestedSwap, hydrate])

  useEffect(() => {
    if (rackDone.current || locations.length === 0) return
    rackDone.current = true
    const known = (id: string | null | undefined) => (id && locations.some((location) => location.id === id) ? id : '')
    const rack = known(draft.locationId) || known(readLastLocationId())
    if (rack) hydrate({ locationId: rack })
  }, [locations, draft.locationId, hydrate])
}

type SaveInput = {
  existing: TyreSet | null | undefined
  draft: EinlagernDraft
  onClose: () => void
  /** A failed save: the error stays with the measurement form, which shows it and keeps every value. */
  onFail: () => void
  binConfirmation: BinOccupancyGate['confirmation']
}

const STATE_CHANGED = 'TYRE_SET_STATE_CHANGED'

/** One request per save. A double tap on Re-Einlagern that hits 409 STATE_CHANGED refetches the stored result. */
export function useEinlagernSave({ existing, draft, onClose, onFail, binConfirmation }: SaveInput) {
  /** The fee is offered and ticked: the order gets the position with this save. */
  const { billFee } = useStorageFeeChoice(true, draft.workshopOrderId, existing?.storageFeeOpen, draft.billStorageFee)
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const create = useCreateTyreSet()
  const action = useTyreSetAction()
  const idempotencyKey = useRef(newIdempotencyKey())
  const binConfirm = useOtherSetConfirm()

  const onSaved = (tyreSetId: string) => {
    onClose()
    navigate(APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', tyreSetId))
  }

  const store = (measurement: Measurement, confirmation: BinOccupancyGate['confirmation']) =>
    existing
      ? action.mutateAsync({ id: existing.id, action: 'check-in', body: { ...buildCheckInBody(draft, measurement, billFee), ...confirmation } })
      : create.mutateAsync({ body: { ...buildCreateBody(draft, measurement, billFee), ...confirmation }, idempotencyKey: idempotencyKey.current })

  const save = async (measurement: Measurement) => {
    try {
      let saved: TyreSet | undefined
      const booked = await binConfirm.runConfirmed(async (confirmation) => {
        saved = await store(measurement, { ...binConfirmation, ...confirmation })
      })
      if (!booked || !saved) return
      writeLastLocationId(draft.locationId)
      toast.success(t('tyreStorage.einlagern.success'))
      onSaved(saved.id)
    } catch (error) {
      if (!existing || normalizeApiError(error)?.code !== STATE_CHANGED) {
        onFail()
        throw error
      }
      await queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      onSaved(existing.id)
    }
  }

  return { save, confirmDialog: binConfirm.dialog }
}
