import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { normalizeApiError } from '@/api/api-error'
import { useAdvanceSalesOrderStatus } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { setCreditLimitWarning } from './credit-limit-warning-store'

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
        const apiError = normalizeApiError(error)
        if (apiError?.code === 'CUSTOMER_CREDIT_LIMIT_EXCEEDED') {
          const { limit = '', used = '', documentAmount = '' } = apiError.params
          setCreditLimitWarning({ orderId, status, limit, used, documentAmount })
          return
        }
        toast.error(translateSalesApiError(t, error, 'errors.generic'))
      }
    },
    [advance, t],
  )
}
