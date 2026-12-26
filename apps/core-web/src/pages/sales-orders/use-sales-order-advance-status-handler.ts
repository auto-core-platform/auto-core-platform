import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAdvanceSalesOrderStatus } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { openCreditLimitWarning } from './credit-limit-warning-store'

/** Moves a sales order to its next status; a rejected step shows the translated error. */
export function useSalesOrderAdvanceStatusHandler() {
  const { t } = useTranslation('sales')
  const advance = useAdvanceSalesOrderStatus()

  return useCallback(
    async (orderId: string, status: SalesOrder['status']) => {
      try {
        await advance.mutateAsync({ orderId, status })
        toast.success(t('orders.detail.advance.done'))
      } catch (error: unknown) {
        if (openCreditLimitWarning(error, { orderId, status })) return
        toast.error(translateSalesApiError(t, error, 'errors.generic'))
      }
    },
    [advance, t],
  )
}
