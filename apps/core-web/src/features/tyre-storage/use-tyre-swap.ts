import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { useCreateTyreSet, useTyreSet, useTyreSetAction, useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
import { useLocations } from '@/api/locations'
import { getErrorMessage } from '@/lib/error-utils'
import { formatOdometer } from './odometer-input'
import { useStorageFeeChoice } from './StorageFeeOption'
import { outboundWarningNote } from './TyreOutboundWarningNotice'
import { tyreOutboundWarning } from './tyre-outbound-warning'
import { useBinOccupancyGate } from './use-bin-occupancy-gate'
import { readLastLocationId, newIdempotencyKey, seasonLabelKey, suggestLabel, writeLastLocationId } from './tyre-einlagern-model'
import {
  buildCheckInBody,
  buildCheckOutBody,
  buildCreateBody,
  NEW_SET,
  oppositeSeason,
  swapBlockedReason,
  pickIncoming,
  pickOutgoingSet,
  type OutgoingCheck,
  type SwapDraft,
} from './tyre-swap-model'

type Measurement = components['schemas']['CreateTyreMeasurementDto']

export type SwapOrder = {
  id: string
  customerId: string
  vehicleId: string
  odometer?: number | null
  plate?: string | null
  /** Booked and not started: the outgoing set can still be assigned (AUT-2440). */
  bookable?: boolean
}

function initialDraft(order: SwapOrder): SwapDraft {
  return {
    outgoingId: '',
    incomingId: NEW_SET,
    season: '',
    label: '',
    locationId: '',
    binLabel: '',
    odometer: order.odometer ? formatOdometer(String(order.odometer)) : '',
    billStorageFee: true,
  }
}

/** Prefills once the vehicle's sets are loaded: outgoing set, opposite season, and its shelf slot (it becomes free). */
function usePrefill(sets: readonly TyreSet[], draft: SwapDraft, patch: (p: Partial<SwapDraft>) => void) {
  const done = useRef(false)
  useEffect(() => {
    if (done.current || sets.length === 0) return
    done.current = true
    const outgoing = pickOutgoingSet(sets)
    if (!outgoing) return
    patch({
      outgoingId: outgoing.id,
      incomingId: pickIncoming(sets, outgoing),
      season: oppositeSeason(outgoing.season),
      locationId: outgoing.locationId ?? readLastLocationId(),
      binLabel: outgoing.binLabel ?? '',
    })
  }, [sets, draft, patch])
}

/**
 * Safety findings of the outgoing set, from its detail: only that response carries the recorded evaluation of a set
 * without a measurement (the vehicle list does not).
 */
function useOutgoingWarning(outgoingId: string) {
  const { data, isError } = useTyreSet(outgoingId || undefined)
  const unchecked: OutgoingCheck = isError ? 'failed' : 'pending'
  return {
    warning: data ? tyreOutboundWarning('check-out', data) : null,
    check: data ? ('ready' as const) : unchecked,
  }
}

/** Occupancy of the incoming bin, warning for the outgoing set and the fee offer of the incoming set. */
function useSwapChecks(order: SwapOrder, sets: readonly TyreSet[], draft: SwapDraft) {
  /** The outgoing set leaves its bin with this swap, so it never counts as an occupant. */
  const bin = useBinOccupancyGate({ locationId: draft.locationId, binLabel: draft.binLabel, excludeSetId: draft.outgoingId || undefined })
  const incoming = sets.find((set) => set.id === draft.incomingId)
  const { warning, check } = useOutgoingWarning(draft.outgoingId)
  const { feeCents, billFee } = useStorageFeeChoice(true, order.id, incoming?.storageFeePeriod, draft.billStorageFee)
  return { bin, incoming, warning, check, feeCents, billFee }
}

type BookingInput = {
  order: SwapOrder
  draft: SwapDraft
  checks: ReturnType<typeof useSwapChecks>
  blockedReason: string | null
  onClose: () => void
}

/** Two requests, in order. A failed second one keeps the done first one: a retry only repeats the rest. */
function useSwapBooking({ order, draft, checks, blockedReason, onClose }: BookingInput) {
  const { t } = useTranslation(['inventory'])
  const [checkedOut, setCheckedOut] = useState(false)
  const action = useTyreSetAction()
  const create = useCreateTyreSet()
  const idempotencyKey = useRef(newIdempotencyKey())
  const pending = action.isPending || create.isPending
  const ctx = { workshopOrderId: order.id, customerId: order.customerId, vehicleId: order.vehicleId }

  const run = async (measurement?: Measurement) => {
    if (pending || blockedReason) return
    if (!checkedOut) {
      const note = outboundWarningNote(checks.warning, '', t)
      await action.mutateAsync({ id: draft.outgoingId, action: 'check-out', body: buildCheckOutBody(draft, ctx, note) })
      setCheckedOut(true)
    }
    const extras = { measurement, billFee: checks.billFee }
    if (draft.incomingId === NEW_SET) {
      await create.mutateAsync({ body: buildCreateBody(draft, ctx, extras), idempotencyKey: idempotencyKey.current })
    } else {
      await action.mutateAsync({ id: draft.incomingId, action: 'check-in', body: buildCheckInBody(draft, ctx, extras) })
    }
    writeLastLocationId(draft.locationId)
    toast.success(t('inventory:tyreStorage.swap.success'))
    onClose()
  }

  const failed = (error: unknown) => toast.error(getErrorMessage(error, t('inventory:tyreStorage.swap.failed')))

  return {
    pending,
    checkedOut,
    /** Throws, so the measurement form can mark the refused field. */
    book: async (measurement: Measurement) => {
      try {
        await run(measurement)
      } catch (error: unknown) {
        failed(error)
        throw error
      }
    },
    submit: () => run().catch(failed),
  }
}

export function useTyreSwap(order: SwapOrder, onClose: () => void) {
  const { t } = useTranslation('inventory')
  const sets = useTyreSetsByVehicle(order.vehicleId).data?.data ?? []
  const racks = (useLocations().data ?? []).filter((loc) => loc.type === 'customer_storage')
  const [draft, setDraft] = useState(() => initialDraft(order))
  const [labelEdited, setLabelEdited] = useState(false)
  const patch = (p: Partial<SwapDraft>) => setDraft((current) => ({ ...current, ...p }))
  usePrefill(sets, draft, patch)
  const checks = useSwapChecks(order, sets, draft)

  const suggested = draft.season ? suggestLabel(t(seasonLabelKey(draft.season)), order.plate) : ''
  useEffect(() => {
    if (!labelEdited && suggested !== draft.label) setDraft((current) => ({ ...current, label: suggested }))
  }, [labelEdited, suggested, draft.label])

  const blockedReason = swapBlockedReason(draft, checks.bin, checks.check)
  const booking = useSwapBooking({ order, draft, checks, blockedReason, onClose })

  return {
    ...checks, ...booking, draft, patch, sets, racks, blockedReason,
    editLabel: (label: string) => { setLabelEdited(true); patch({ label }) },
  }
}
