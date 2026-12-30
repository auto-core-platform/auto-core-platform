import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { TyreSet } from '@/api/tyre-storage'
import { useMarkCustomerInformed } from '@/api/tyre-storage-customer-informed'
import { getErrorMessage } from '@/lib/error-utils'

/** Run context of the "customer informed" action, for the page button and Cmd+K. */
export function useCustomerInformedContext() {
  const { t } = useTranslation('inventory')
  const { mutate, isPending } = useMarkCustomerInformed()
  const markInformed = useCallback(
    (tyreSet: TyreSet) =>
      mutate(tyreSet.id, {
        onError: (error) => toast.error(getErrorMessage(error, t('tyreStorage.replacement.informFailed'))),
      }),
    [mutate, t],
  )
  return useMemo(() => ({ markInformed, pending: isPending }), [markInformed, isPending])
}
