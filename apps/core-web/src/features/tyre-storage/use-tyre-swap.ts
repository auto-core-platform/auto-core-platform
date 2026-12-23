import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useSwapTyreSets, useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
import { useLocations } from '@/api/locations'
import { getErrorMessage } from '@/lib/error-utils'
import { formatOdometer } from './odometer-input'
import { isOtherSetRefusal, useOtherSetConfirm } from './use-other-set-confirm'
import { readLastLocationId, newIdempotencyKey, seasonLabelKey, suggestLabel, writeLastLocationId } from './tyre-einlagern-model'
import {
  buildSwapBody,
  isSwapValid,
  NEW_SET,
  oppositeSeason,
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
    rimType: '',
    odometer: order.odometer ? formatOdometer(String(order.odometer)) : '',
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

export function useTyreSwap(order: SwapOrder, onClose: () => void) {
  const { t } = useTranslation('inventory')
  const sets = useTyreSetsByVehicle(order.vehicleId).data?.data ?? []
  const racks = (useLocations().data ?? []).filter((loc) => loc.type === 'customer_storage')
  const [draft, setDraft] = useState(() => initialDraft(order))
  const [labelEdited, setLabelEdited] = useState(false)
  const swap = useSwapTyreSets()
  const otherSet = useOtherSetConfirm()
  const idempotencyKey = useRef(newIdempotencyKey())
  const patch = (p: Partial<SwapDraft>) => setDraft((current) => ({ ...current, ...p }))
  usePrefill(sets, draft, patch)

  const suggested = draft.season ? suggestLabel(t(seasonLabelKey(draft.season)), order.plate) : ''
  useEffect(() => {
    if (!labelEdited && suggested !== draft.label) setDraft((current) => ({ ...current, label: suggested }))
  }, [labelEdited, suggested, draft.label])

  const ctx = { workshopOrderId: order.id, customerId: order.customerId, vehicleId: order.vehicleId }
  const pending = swap.isPending

  /** One request: both steps or neither. A failed one keeps the inputs for the retry. */
  const submit = async () => {
    if (pending || !isSwapValid(draft)) return
    try {
      const booked = await otherSet.runConfirmed((confirmation) =>
        swap.mutateAsync({ body: { ...buildSwapBody(draft, ctx), ...confirmation }, idempotencyKey: idempotencyKey.current }))
      if (!booked) return
      writeLastLocationId(draft.locationId)
      toast.success(t('tyreStorage.swap.success'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tyreStorage.swap.failed')))
    }
  }

  return {
    draft, patch, sets, racks, pending, submit,
    // Asking about another assigned set is no lost answer: nothing was booked.
    unconfirmed: swap.isError && !isOtherSetRefusal(swap.error),
    confirmDialog: otherSet.dialog,
    valid: isSwapValid(draft),
    editLabel: (label: string) => { setLabelEdited(true); patch({ label }) },
  }
}
