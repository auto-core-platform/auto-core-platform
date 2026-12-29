import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetWorkshopPartPickExclusion } from '@/api/workshop-part-requests'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-4089: excludes a free-text part from picking; the toast takes it back. */
export function usePartPickExclusion(): (lineItemId: string) => void {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useSetWorkshopPartPickExclusion()
  return useCallback(
    (lineItemId: string) => {
      const store = async (excluded: boolean) => {
        try {
          await mutateAsync({ lineItemId, excluded })
          if (!excluded) return
          toast.success(t('pick.requests.excluded'), {
            action: { label: t('pick.requests.undo'), onClick: () => void store(false) },
          })
        } catch (error: unknown) {
          toast.error(getErrorMessage(error, t('pick.requests.excludeFailed')))
        }
      }
      void store(true)
    },
    [mutateAsync, t],
  )
}
