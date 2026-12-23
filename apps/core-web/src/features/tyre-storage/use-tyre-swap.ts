import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useCreateTyreSet, useTyreSetAction, useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
import { useLocations } from '@/api/locations'
import { getErrorMessage } from '@/lib/error-utils'
import { formatOdometer } from './odometer-input'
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
import { tyreOwnerNotice } from './tyre-owner'
import { useOwnerConfirm } from './use-owner-confirm'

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

/** Both sets of a swap against the order's customer; only the outgoing one is handed out and needs the confirmation. */
function useSwapOwners(sets: TyreSet[], customerId: string, draft: SwapDraft, checkedOut: boolean) {
  const notice = (id: string) => tyreOwnerNotice(sets.find((set) => set.id === id), customerId)
  const outgoingOwner = useOwnerConfirm(checkedOut ? null : notice(draft.outgoingId), draft.outgoingId)
  return { outgoingOwner, incomingOwner: notice(draft.incomingId), valid: isSwapValid(draft) && !outgoingOwner.required }
}

/** Keeps the suggested label of a new set until the user types one. */
function useSuggestedLabel(draft: SwapDraft, plate: string | null | undefined, edited: boolean, patch: (p: Partial<SwapDraft>) => void) {
  const { t } = useTranslation('inventory')
  const suggested = draft.season ? suggestLabel(t(seasonLabelKey(draft.season)), plate) : ''
  useEffect(() => {
    if (!edited && suggested !== draft.label) patch({ label: suggested })
  }, [edited, suggested, draft.label, patch])
}

export function useTyreSwap(order: SwapOrder, onClose: () => void) {
  const { t } = useTranslation('inventory')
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
  const { outgoingOwner, incomingOwner, valid } = useSwapOwners(sets, order.customerId, draft, checkedOut)

  useSuggestedLabel(draft, order.plate, labelEdited, patch)

  const ctx = { workshopOrderId: order.id, customerId: order.customerId, vehicleId: order.vehicleId }
  const pending = action.isPending || create.isPending

  /** Two requests, in order. A failed second one keeps the done first one: a retry only repeats the rest. */
  const submit = async () => {
    if (pending || !valid) return
    try {
      if (!checkedOut) {
        await action.mutateAsync({ id: draft.outgoingId, action: 'check-out', body: buildCheckOutBody(draft, ctx, outgoingOwner.confirmed) })
        setCheckedOut(true)
      }
      if (draft.incomingId === NEW_SET) {
        await create.mutateAsync({ body: buildCreateBody(draft, ctx), idempotencyKey: idempotencyKey.current })
      } else {
        await action.mutateAsync({ id: draft.incomingId, action: 'check-in', body: buildCheckInBody(draft, ctx) })
      }
      writeLastLocationId(draft.locationId)
      toast.success(t('tyreStorage.swap.success'))
      onClose()
    } catch (error: unknown) {
      outgoingOwner.noteRefusal(error)
      toast.error(getErrorMessage(error, t('tyreStorage.swap.failed')))
    }
  }

  return {
    draft, patch, sets, racks, pending, checkedOut, submit, outgoingOwner, incomingOwner,
    valid,
    editLabel: (label: string) => { setLabelEdited(true); patch({ label }) },
  }
}
