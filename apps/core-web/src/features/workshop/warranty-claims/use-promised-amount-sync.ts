import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { WarrantyClaim } from '@/api/types'
import type { ClaimBase } from './claim-save-base'
import { parseClaimedAmount, type WarrantyClaimDraft } from './warranty-claim-form'

type DraftRef = MutableRefObject<WarrantyClaimDraft>

function sameAmountText(a: string, b: string): boolean {
  const [left, right] = [parseClaimedAmount(a), parseClaimedAmount(b)]
  return a === b || (left.valid && right.valid && left.value === right.value)
}

/**
 * AUT-4229: an answer file can change the promised amount while the editor is open. Untouched fields
 * take the new values, so the field and the bearer choice match the claim. Own saves change nothing.
 */
export function usePromisedAmountSync(
  claim: WarrantyClaim,
  savedRef: DraftRef,
  latestRef: DraftRef,
  baseRef: MutableRefObject<ClaimBase>,
  setDraft: Dispatch<SetStateAction<WarrantyClaimDraft>>,
) {
  const { approvedAmountNet, differenceBearer } = claim
  useEffect(() => {
    const server = { approvedAmount: approvedAmountNet ?? '', differenceBearer: differenceBearer ?? ('' as const) }
    const saved = savedRef.current
    const latest = latestRef.current
    const untouched =
      latest.approvedAmount === saved.approvedAmount && latest.differenceBearer === saved.differenceBearer
    const same =
      sameAmountText(saved.approvedAmount, server.approvedAmount) &&
      saved.differenceBearer === server.differenceBearer
    if (!untouched || same) return
    savedRef.current = { ...saved, ...server }
    baseRef.current = {
      ...baseRef.current,
      approvedAmountNet: approvedAmountNet == null ? null : Number(approvedAmountNet),
      differenceBearer,
    }
    latestRef.current = { ...latest, ...server }
    setDraft(latestRef.current)
  }, [approvedAmountNet, differenceBearer, savedRef, latestRef, baseRef, setDraft])
}

/**
 * The approval dialog brings its own amount, so what is left in the editor's field must not stop it:
 * the field goes back to the saved values before the dialog's are sent.
 */
export function dropFieldAmountsFor(
  dialogValues: { approvedAmountNet?: number | null },
  savedRef: DraftRef,
  latestRef: DraftRef,
  setDraft: Dispatch<SetStateAction<WarrantyClaimDraft>>,
) {
  if (dialogValues.approvedAmountNet === undefined) return
  const { approvedAmount, differenceBearer } = savedRef.current
  latestRef.current = { ...latestRef.current, approvedAmount, differenceBearer }
  setDraft(latestRef.current)
}
