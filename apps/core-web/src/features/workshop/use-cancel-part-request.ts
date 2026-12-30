import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelWorkshopPartRequest } from '@/api/workshop-part-lines'
import { getErrorMessage } from '@/lib/error-utils'

/** Cancels one open mechanic request and reports the outcome (AUT-2506). */
export function useCancelPartRequestById(): (lineItemId: string) => Promise<void> {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useCancelWorkshopPartRequest()
  return useCallback(
    async (lineItemId: string) => {
      try {
        await mutateAsync({ lineItemId })
        toast.success(t('partBlockers.cancelled'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('partBlockers.cancelFailed')))
      }
    },
    [mutateAsync, t],
  )
}
