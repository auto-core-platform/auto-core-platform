import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useReleaseSalesOrderPicks } from '@/api/sales-orders'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'

/** "Kommissionierung zurücksetzen" for a whole order, or for one line when `itemId` is given. */
export function useSalesOrderReleasePicksHandler() {
  const { t } = useTranslation('sales')
  const releaseMutation = useReleaseSalesOrderPicks()

  return useCallback(
    async (orderId: string, itemId?: string) => {
      try {
        await releaseMutation.mutateAsync({ orderId, itemId })
        toast.success(t('orders.detail.picksReleased'))
      } catch (error: unknown) {
        toast.error(translateSalesApiError(t, error, 'errors.generic'))
      }
    },
    [releaseMutation, t],
  )
}
