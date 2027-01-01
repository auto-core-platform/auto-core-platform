import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { WarrantyClaim } from '@/api/types'
import { draftFromClaim, type WarrantyClaimDraft } from './warranty-claim-form'

type DraftRef = MutableRefObject<WarrantyClaimDraft>

function sameAmountText(a: string, b: string): boolean {
  return a === b || (a !== '' && b !== '' && Number(a.replace(',', '.')) === Number(b))
}

/**
 * AUT-4229: an answer file can change the promised amount while the editor is open. Untouched fields
 * take the new values, so the field and the bearer choice match the claim. Own saves change nothing.
 */
export function usePromisedAmountSync(
  claim: WarrantyClaim,
  savedRef: DraftRef,
  latestRef: DraftRef,
  setDraft: Dispatch<SetStateAction<WarrantyClaimDraft>>,
) {
  const { approvedAmountNet, differenceBearer } = claim
  useEffect(() => {
    const server = draftFromClaim({ ...claim, approvedAmountNet, differenceBearer })
    const saved = savedRef.current
    const latest = latestRef.current
    const untouched =
      latest.approvedAmount === saved.approvedAmount && latest.differenceBearer === saved.differenceBearer
    const same =
      sameAmountText(saved.approvedAmount, server.approvedAmount) &&
      saved.differenceBearer === server.differenceBearer
    if (!untouched || same) return
    const next = { approvedAmount: server.approvedAmount, differenceBearer: server.differenceBearer }
    savedRef.current = { ...saved, ...next }
    latestRef.current = { ...latest, ...next }
    setDraft(latestRef.current)
    // Only a change of these two values is of interest.
  }, [approvedAmountNet, differenceBearer])
}
