import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { UpdateWarrantyClaimPayload, WarrantyClaim } from '@/api/types'
import { fetchWarrantyClaim, useUpdateWarrantyClaim, warrantyClaimKeys } from '@/api/warranty-claims'
import { ClientValidationError } from '@/api/api-error'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import {
  baseAfterSave,
  baseAfterUnanswered,
  baseFor,
  canStillEdit,
  claimValues,
  reloadEditState,
  takeOverEditState,
  type ClaimBase,
} from './claim-save-base'
import { holdClaimEdit, readHeldClaimEdit, releaseClaimEdit, useHeldClaimEdit } from './claim-stale-store'
import { draftFromClaim, type WarrantyClaimDraft } from './warranty-claim-form'

export const WARRANTY_CLAIM_STALE_CODE = 'WARRANTY_CLAIM_STALE'

/**
 * The editor's draft and its saves. A save that somebody else overtook is refused by the server (AUT-4236);
 * from then on nothing is sent until the advisor has reloaded and chosen, and the typed values stay.
 */
export function useClaimSaving(orderId: string, claim: WarrantyClaim) {
  const { t } = useTranslation(['workshop', 'errors'])
  const updateClaim = useUpdateWarrantyClaim()
  const held = useHeldClaimEdit(claim.id)
  const [initial] = useState(() => {
    const kept = readHeldClaimEdit(claim.id)?.refs
    if (kept) return { latest: kept.latest.current, saved: kept.saved.current, base: kept.base.current }
    const draft = draftFromClaim(claim)
    return { latest: draft, saved: draft, base: claimValues(claim) }
  })
  // Last draft the API acknowledged. Saves send only what differs from it.
  const savedDraftRef = useRef<WarrantyClaimDraft>(initial.saved)
  const latestDraftRef = useRef<WarrantyClaimDraft>(initial.latest)
  const baseRef = useRef<ClaimBase>(initial.base)
  const [draft, setDraft] = useState<WarrantyClaimDraft>(initial.latest)
  const [reloading, setReloading] = useState(false)
  /** A save without a verdict of the server: it may have been stored. */
  const unansweredRef = useRef<UpdateWarrantyClaimPayload | null>(null)
  const queryClient = useQueryClient()
  const refs = { latest: latestDraftRef, saved: savedDraftRef, base: baseRef }

  // A save of the editor before this one can be refused after this one is on screen: its entries are taken over.
  useEffect(() => {
    if (!held || held.refs.latest === latestDraftRef) return
    const taken = takeOverEditState(
      { latest: held.refs.latest.current, saved: held.refs.saved.current, base: held.refs.base.current },
      { latest: latestDraftRef.current, saved: savedDraftRef.current, base: baseRef.current },
      initial.saved,
    )
    latestDraftRef.current = taken.latest
    savedDraftRef.current = taken.saved
    baseRef.current = taken.base
    setDraft(latestDraftRef.current)
    holdClaimEdit(claim.id, { latest: latestDraftRef, saved: savedDraftRef, base: baseRef }, held.review)
  }, [held, claim.id, initial])

  const staleError = () => new ClientValidationError(t('errors:codes.WARRANTY_CLAIM_STALE'))

  /** Before the next save: learns whether a save without an answer was stored after all. */
  const settleUnanswered = async () => {
    const payload = unansweredRef.current
    if (!payload) return
    const fresh = await fetchWarrantyClaim(orderId, claim.id)
    baseRef.current = baseAfterUnanswered(baseRef.current, payload, fresh)
    unansweredRef.current = null
  }

  const send = async (payload: UpdateWarrantyClaimPayload) => {
    if (readHeldClaimEdit(claim.id)) throw staleError()
    await settleUnanswered()
    const generation = getClientSessionGeneration()
    try {
      const saved = await updateClaim.mutateAsync({
        orderId,
        claimId: claim.id,
        payload: { ...payload, base: baseFor(baseRef.current, payload) },
      })
      baseRef.current = baseAfterSave(baseRef.current, payload, saved)
    } catch (error: unknown) {
      const status = getErrorStatus(error)
      if (status === null || status >= 500) unansweredRef.current = payload
      // A refusal that arrives after a sign-out or tenant switch is not kept for whoever comes next.
      if (getErrorCode(error) === WARRANTY_CLAIM_STALE_CODE && generation === getClientSessionGeneration()) {
        holdClaimEdit(claim.id, refs)
      }
      throw error
    }
  }

  const show = (next: WarrantyClaimDraft) => {
    latestDraftRef.current = next
    setDraft(next)
  }

  /** Reads the claim again. True when nothing is left to choose and the own entries can be saved. */
  const reload = async (): Promise<boolean> => {
    setReloading(true)
    try {
      const fresh = await fetchWarrantyClaim(orderId, claim.id)
      const next = reloadEditState(
        { latest: latestDraftRef.current, saved: savedDraftRef.current, base: baseRef.current },
        fresh,
      )
      savedDraftRef.current = next.saved
      baseRef.current = next.base
      show(next.latest)
      if (next.conflicts.length === 0) {
        releaseClaimEdit(claim.id)
        return true
      }
      holdClaimEdit(claim.id, refs, {
        conflicts: next.conflicts,
        status: fresh.status,
        theirs: next.saved,
        open: true,
      })
      // The page shows the claim as it was just read; a new status mounts the editor anew, which keeps the draft.
      queryClient.setQueryData(warrantyClaimKeys.detail(orderId, claim.id), fresh)
      return false
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshop:warranty.stale.reloadFailed')))
      return false
    } finally {
      setReloading(false)
    }
  }

  const setOpen = (open: boolean) => {
    const current = readHeldClaimEdit(claim.id)
    if (current?.review) holdClaimEdit(claim.id, current.refs, { ...current.review, open })
  }

  /**
   * Ends the choice. The overtaken entries take the reloaded values; with `keepMine` only those that can
   * no longer be edited do.
   */
  const resolve = (keepMine: boolean) => {
    const review = held?.review
    const dropped = review?.conflicts.filter((field) => !keepMine || !canStillEdit(field, review.status)) ?? []
    const server: Partial<WarrantyClaimDraft> = Object.fromEntries(
      dropped.map((field) => [field, savedDraftRef.current[field]]),
    )
    show({ ...latestDraftRef.current, ...server })
    releaseClaimEdit(claim.id)
  }

  return {
    draft,
    setDraft,
    savedDraftRef,
    latestDraftRef,
    baseRef,
    show,
    send,
    isHeld: () => readHeldClaimEdit(claim.id) !== null,
    stale: { held: held !== null, review: held?.review ?? null, reloading, reload, setOpen, resolve },
  }
}
