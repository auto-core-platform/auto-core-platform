import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAdvanceSalesOrderStatus } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { openCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import { flushOrderEdits } from './sales-order-edit-flush'

/**
 * Moves a sales order to its next status; a rejected step shows the translated error. Pending edits are saved first, and
 * lines that cannot be saved stop it. `onDone` runs once the status is set, also after the credit limit was overridden.
 */
export function useSalesOrderAdvanceStatusHandler() {
  const { t } = useTranslation('sales')
  const advance = useAdvanceSalesOrderStatus()

  return useCallback(
    async (orderId: string, status: SalesOrder['status'], onDone?: () => Promise<void>) => {
      try {
        if (!(await flushOrderEdits(orderId))) return
        await advance.mutateAsync({ orderId, status })
        toast.success(t('orders.detail.advance.done'))
      } catch (error: unknown) {
        if (openCreditLimitWarning(error, { orderId, status, onDone })) return
        toast.error(translateSalesApiError(t, error, 'errors.generic'))
        return
      }
      await onDone?.()
    },
    [advance, t],
  )
}
