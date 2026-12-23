import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { useCreateTyreSet, useTyreSetAction, useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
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
  type SwapDraft,
} from './tyre-swap-model'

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

/** Occupancy of the incoming bin, warning for the outgoing set and the fee offer of the incoming set. */
function useSwapChecks(order: SwapOrder, sets: readonly TyreSet[], draft: SwapDraft) {
  /** The outgoing set leaves its bin with this swap, so it never counts as an occupant. */
  const bin = useBinOccupancyGate({ locationId: draft.locationId, binLabel: draft.binLabel, excludeSetId: draft.outgoingId || undefined })
  const outgoing = sets.find((set) => set.id === draft.outgoingId)
  const incoming = sets.find((set) => set.id === draft.incomingId)
  const warning = outgoing ? tyreOutboundWarning('check-out', outgoing) : null
  const { feeCents, billFee } = useStorageFeeChoice(true, order.id, incoming?.storageFeePeriod, draft.billStorageFee)
  return { bin, incoming, warning, feeCents, billFee }
}

export function useTyreSwap(order: SwapOrder, onClose: () => void) {
  const { t } = useTranslation(['inventory'])
  const sets = useTyreSetsByVehicle(order.vehicleId).data?.data ?? []
  const racks = (useLocations().data ?? []).filter((loc) => loc.type === 'customer_storage')
  const [draft, setDraft] = useState(() => initialDraft(order))
  const [labelEdited, setLabelEdited] = useState(false)
  const [checkedOut, setCheckedOut] = useState(false)
  const action = useTyreSetAction()
  const create = useCreateTyreSet()
  const idempotencyKey = useRef(newIdempotencyKey())
  const patch = (p: Partial<SwapDraft>) => setDraft((current) => ({ ...current, ...p }))
  usePrefill(sets, draft, patch)
  const checks = useSwapChecks(order, sets, draft)

  const suggested = draft.season ? suggestLabel(t(`inventory:${seasonLabelKey(draft.season)}`), order.plate) : ''
  useEffect(() => {
    if (!labelEdited && suggested !== draft.label) setDraft((current) => ({ ...current, label: suggested }))
  }, [labelEdited, suggested, draft.label])

  const ctx = { workshopOrderId: order.id, customerId: order.customerId, vehicleId: order.vehicleId }
  const pending = action.isPending || create.isPending
  const blockedReason = swapBlockedReason(draft, checks.bin)

  /** Two requests, in order. A failed second one keeps the done first one: a retry only repeats the rest. */
  const book = async (measurement?: components['schemas']['CreateTyreMeasurementDto']) => {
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
    ...checks, draft, patch, sets, racks, pending, checkedOut, blockedReason,
    /** Throws, so the measurement form can mark the refused field. */
    book: async (measurement: components['schemas']['CreateTyreMeasurementDto']) => {
      try {
        await book(measurement)
      } catch (error: unknown) {
        failed(error)
        throw error
      }
    },
    submit: () => book().catch(failed),
    editLabel: (label: string) => { setLabelEdited(true); patch({ label }) },
  }
}
