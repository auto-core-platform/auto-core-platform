import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { canOverridePayerReferences } from '@/access/legacy-roles'
import { useAuthSession } from '@/api/auth-session'
import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PayerReferenceIssueControl } from '@/pages/workshop/components/PayerReferenceIssueControl'
import { flushOrderEdits } from './sales-order-edit-flush'

/** AUT-4910: the customer's order number can change until the invoice is issued, also after delivery. */
export function isOrderNumberOpen({ status, invoice, delivery }: SalesOrder): boolean {
  if (status === 'CANCELLED' || status === 'INVOICED' || delivery?.invoice) return false
  return !invoice || invoice.status === 'DRAFT'
}

/** The invoice recipient asks for a number (never the person who picks up) and the open order has none. */
export function isOrderNumberMissing(order: SalesOrder): boolean {
  const recipient = order.bill_to_customer ?? order.customer
  return Boolean(recipient.requires_order_number && !order.payer_order_number) && isOrderNumberOpen(order)
}

/** Saves the number after pending line edits; a refusal is shown and thrown, so the field keeps the entry. */
export function useSaveOrderNumber(orderId: string) {
  const { t } = useTranslation('sales')
  const update = useUpdateSalesOrder()
  return async (value: string) => {
    // A failed line save already says why and stays on screen.
    if (!(await flushOrderEdits(orderId))) throw new Error()
    try {
      await update.mutateAsync({ id: orderId, data: { payerOrderNumber: value.trim() || null } })
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error))
      throw error
    }
  }
}

/**
 * Issuing an invoice without the number the recipient asks for: the warning with the reason field for owner and admin,
 * why the confirm button is disabled, and the reason to send.
 */
export function useOrderNumberIssue(missing: boolean) {
  const { t } = useTranslation('sales')
  const canOverride = canOverridePayerReferences(useAuthSession().data?.activeRole)
  const [reason, setReason] = useState('')
  useEffect(() => {
    // The shared warning has its texts with the workshop.
    if (missing) void ensureNamespaceLoaded('workshop')
  }, [missing])
  const blocked = canOverride ? t('orders.customerNumber.reasonNeeded') : t('orders.customerNumber.missing')
  return {
    notice: missing ? <PayerReferenceIssueControl missing={{ orderNumber: true, approval: false }} onReasonChange={setReason} /> : null,
    blockedReason: missing && !reason ? blocked : null,
    override: missing && reason ? reason : undefined,
    reset: () => setReason(''),
  }
}
