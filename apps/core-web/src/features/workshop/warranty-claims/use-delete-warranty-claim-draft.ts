import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useDeleteWarrantyClaim } from '@/api/warranty-claims'
import { getErrorMessage } from '@/lib/error-utils'

type DraftSaves = {
  /** Drops the pending autosave and waits for a running one. */
  stop: () => Promise<void>
  /** Saves the edits again after a failed delete. */
  resume: () => void
}

/** Confirmation state and delete call for a never submitted draft. */
export function useDeleteWarrantyClaimDraft(orderId: string, claimId: string) {
  const { t } = useTranslation('workshop')
  const deleteClaim = useDeleteWarrantyClaim()
  const [open, setOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  /** True from the confirmation on: the editor must not save into a claim that is going away. */
  const isDiscarded = useRef(false)

  const confirm = async (saves: DraftSaves) => {
    if (isDiscarded.current) return
    isDiscarded.current = true
    setIsDeleting(true)
    try {
      await saves.stop()
      await deleteClaim.mutateAsync({ orderId, claimId })
      setOpen(false)
      toast.success(t('warranty.editor.draftDeleted'))
    } catch (error: unknown) {
      isDiscarded.current = false
      saves.resume()
      toast.error(getErrorMessage(error, t('warranty.editor.deleteFailed')))
    } finally {
      setIsDeleting(false)
    }
  }

  return { open, setOpen, isDeleting, isDiscarded, confirm }
}
