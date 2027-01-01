import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { UpdateWarrantyClaimPayload, WarrantyClaim } from '@/api/types'
import { fetchWarrantyClaim, useUpdateWarrantyClaim } from '@/api/warranty-claims'
import { ClientValidationError } from '@/api/api-error'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { baseAfterSave, baseFor, claimValues, reloadEditState, type ClaimBase } from './claim-save-base'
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
  const refs = { latest: latestDraftRef, saved: savedDraftRef, base: baseRef }

  // A save of the editor before this one can be refused after this one is on screen: its entries are taken over.
  useEffect(() => {
    if (!held || held.refs.latest === latestDraftRef) return
    latestDraftRef.current = held.refs.latest.current
    savedDraftRef.current = held.refs.saved.current
    baseRef.current = held.refs.base.current
    setDraft(latestDraftRef.current)
    holdClaimEdit(claim.id, { latest: latestDraftRef, saved: savedDraftRef, base: baseRef }, held.review)
  }, [held, claim.id])

  const staleError = () => new ClientValidationError(t('errors:codes.WARRANTY_CLAIM_STALE'))

  const send = async (payload: UpdateWarrantyClaimPayload) => {
    if (readHeldClaimEdit(claim.id)) throw staleError()
    try {
      const saved = await updateClaim.mutateAsync({
        orderId,
        claimId: claim.id,
        payload: { ...payload, base: baseFor(baseRef.current, payload) },
      })
      baseRef.current = baseAfterSave(baseRef.current, payload, saved)
    } catch (error: unknown) {
      if (getErrorCode(error) === WARRANTY_CLAIM_STALE_CODE) holdClaimEdit(claim.id, refs)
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
      holdClaimEdit(claim.id, refs, { conflicts: next.conflicts, status: fresh.status, theirs: next.saved })
      return false
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshop:warranty.stale.reloadFailed')))
      return false
    } finally {
      setReloading(false)
    }
  }

  /** Ends the choice. With `keepMine` false the overtaken entries take the reloaded values. */
  const resolve = (keepMine: boolean) => {
    if (!keepMine) {
      const server: Partial<WarrantyClaimDraft> = Object.fromEntries(
        (held?.review?.conflicts ?? []).map((field) => [field, savedDraftRef.current[field]]),
      )
      show({ ...latestDraftRef.current, ...server })
    }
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
    stale: { held: held !== null, review: held?.review ?? null, reloading, reload, resolve },
  }
}
