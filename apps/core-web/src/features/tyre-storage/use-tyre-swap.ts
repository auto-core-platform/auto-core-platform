import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useCreateTyreSet, useTyreSetAction, useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
import { useLocations } from '@/api/locations'
import { getErrorMessage } from '@/lib/error-utils'
import { formatOdometer } from './odometer-input'
import { useOtherSetConfirm } from './use-other-set-confirm'
import { readLastLocationId, newIdempotencyKey, seasonLabelKey, suggestLabel, writeLastLocationId } from './tyre-einlagern-model'
import {
  buildCheckInBody,
  buildCheckOutBody,
  buildCreateBody,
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

/** The swap's check-out: booked once, and confirmed first when another set is assigned to the order (AUT-4162). */
function useSwapCheckOut(action: ReturnType<typeof useTyreSetAction>) {
  const [checkedOut, setCheckedOut] = useState(false)
  const otherSet = useOtherSetConfirm()
  /** `false`: the member declined to hand out this set. A retry after a booked check-out skips it. */
  const handOut = async (id: string, body: ReturnType<typeof buildCheckOutBody>) => {
    if (checkedOut) return true
    const booked = await otherSet.runConfirmed((confirmation) =>
      action.mutateAsync({ id, action: 'check-out', body: { ...body, ...confirmation } }))
    if (booked) setCheckedOut(true)
    return booked
  }
  return { checkedOut, handOut, confirmDialog: otherSet.dialog }
}

export function useTyreSwap(order: SwapOrder, onClose: () => void) {
  const { t } = useTranslation('inventory')
  const sets = useTyreSetsByVehicle(order.vehicleId).data?.data ?? []
  const racks = (useLocations().data ?? []).filter((loc) => loc.type === 'customer_storage')
  const [draft, setDraft] = useState(() => initialDraft(order))
  const [labelEdited, setLabelEdited] = useState(false)
  const action = useTyreSetAction()
  const outgoing = useSwapCheckOut(action)
  const create = useCreateTyreSet()
  const idempotencyKey = useRef(newIdempotencyKey())
  const patch = (p: Partial<SwapDraft>) => setDraft((current) => ({ ...current, ...p }))
  usePrefill(sets, draft, patch)

  const suggested = draft.season ? suggestLabel(t(seasonLabelKey(draft.season)), order.plate) : ''
  useEffect(() => {
    if (!labelEdited && suggested !== draft.label) setDraft((current) => ({ ...current, label: suggested }))
  }, [labelEdited, suggested, draft.label])

  const ctx = { workshopOrderId: order.id, customerId: order.customerId, vehicleId: order.vehicleId }
  const pending = action.isPending || create.isPending

  /** Two requests, in order. A failed second one keeps the done first one: a retry only repeats the rest. */
  const submit = async () => {
    if (pending || !isSwapValid(draft)) return
    try {
      if (!(await outgoing.handOut(draft.outgoingId, buildCheckOutBody(draft, ctx)))) return
      if (draft.incomingId === NEW_SET) {
        await create.mutateAsync({ body: buildCreateBody(draft, ctx), idempotencyKey: idempotencyKey.current })
      } else {
        await action.mutateAsync({ id: draft.incomingId, action: 'check-in', body: buildCheckInBody(draft, ctx) })
      }
      writeLastLocationId(draft.locationId)
      toast.success(t('tyreStorage.swap.success'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tyreStorage.swap.failed')))
    }
  }

  return {
    draft, patch, sets, racks, pending, submit,
    checkedOut: outgoing.checkedOut,
    confirmDialog: outgoing.confirmDialog,
    valid: isSwapValid(draft),
    editLabel: (label: string) => { setLabelEdited(true); patch({ label }) },
  }
}
