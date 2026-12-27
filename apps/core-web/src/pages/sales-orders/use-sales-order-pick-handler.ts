import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { usePickSalesOrder } from '@/api/sales-orders'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { flushOrderEdits } from './sales-order-edit-flush'

/** "Bereitgelegt" for a whole order, or for one line when `itemId` is given. */
export function useSalesOrderPickHandler() {
  const { t } = useTranslation('sales')
  const pickMutation = usePickSalesOrder()

  return useCallback(
    async (orderId: string, itemId?: string) => {
      // Pending line edits reach the server first: it picks up to the stored quantity.
      if (!(await flushOrderEdits(orderId))) return
      try {
        await pickMutation.mutateAsync({ orderId, itemId })
        toast.success(t('orders.detail.picksSaved'))
      } catch (error: unknown) {
        toast.error(translateSalesApiError(t, error, 'errors.generic'))
      }
    },
    [pickMutation, t],
  )
}
