import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import type { WarrantyClaimType } from '@/api/types'
import { useRefileWarrantyClaim, useRevertWarrantyClaimDecision } from '@/api/warranty-claims'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { getErrorMessage } from '@/lib/error-utils'

/** Saves what is still open in the editor. False means it did not save, so nothing else may happen. */
type Save = () => Promise<boolean>

/** AUT-4234: filing a rejected claim again and taking a decision back, with their two confirmations. */
export function useClaimAftercare(orderId: string, claimId: string) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const refileClaim = useRefileWarrantyClaim()
  const revertClaim = useRevertWarrantyClaimDecision()
  const [open, setOpen] = useState<'refile' | 'revert' | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const run = async (save: Save, step: () => Promise<void>, failure: string) => {
    setIsSaving(true)
    try {
      if (await save()) await step()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, failure))
    } finally {
      setIsSaving(false)
    }
  }

  const refile = (type: WarrantyClaimType, save: Save) =>
    run(
      save,
      async () => {
        const draft = await refileClaim.mutateAsync({ orderId, claimId, type })
        toast.success(t('warranty.editor.refiled'))
        setOpen(null)
        const search = new URLSearchParams({ [WARRANTY_CLAIM_SEARCH_PARAM]: draft.id }).toString()
        navigate({ search }, { replace: true })
      },
      t('warranty.editor.refileFailed'),
    )

  const revert = (save: Save) =>
    run(
      save,
      async () => {
        await revertClaim.mutateAsync({ orderId, claimId })
        toast.success(t('warranty.editor.reverted'))
        setOpen(null)
      },
      t('warranty.editor.revertFailed'),
    )

  return {
    open,
    close: () => setOpen(null),
    isPending: isSaving,
    refile,
    revert,
    handlers: {
      refile: () => setOpen('refile'),
      revertDecision: () => setOpen('revert'),
    },
  }
}

export type ClaimAftercare = ReturnType<typeof useClaimAftercare>
