import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { PayerMissingHint } from '@/components/workshop/OrderPayerChoice'
import { PayerEditorForm } from '@/components/workshop/PayerEditorForm'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { payerMissingFields } from '@/features/workshop/order-payer'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

/** AUT-3337: changes who gets the invoice of the order. The invoice draft has its own recipient field. */
export function SalesOrderBillToEditor({ order, initialFocus }: { order: SalesOrder; initialFocus: boolean }) {
  const { t } = useTranslation('sales')
  const updateOrder = useUpdateSalesOrder()
  const field = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (initialFocus) field.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
  }, [initialFocus])
  const billTo = order.bill_to_customer

  return (
    <div ref={field} className="flex min-w-0 flex-col gap-2">
      {/* The picker names itself for screen readers. */}
      <div className="text-sm font-medium leading-none" aria-hidden="true">
        {t('orders.detail.billTo.title')}
      </div>
      <PayerEditorForm
        orderId={order.id}
        customerId={order.customer_id}
        value={billTo ? { id: billTo.id, name: getCustomerDisplayName(billTo) ?? '' } : null}
        pending={updateOrder.isPending}
        labels={{
          none: t('orders.detail.billTo.self'),
          search: t('orders.detail.billTo.search'),
          loading: t('orders.detail.billTo.loading'),
          empty: t('orders.detail.billTo.empty'),
          clear: t('orders.detail.billTo.clear'),
          ariaLabel: t('orders.detail.billTo.title'),
        }}
        exceptionLabel={t('orders.detail.billTo.saveException')}
        onSave={async (next, exception) => {
          await updateOrder.mutateAsync({ id: order.id, data: { billToCustomerId: next?.id ?? null, ...exception } })
          toast.success(t('orders.detail.billTo.saved'))
        }}
        onError={(error) => toast.error(translateSalesApiError(t, error, 'errors.generic'))}
      />
    </div>
  )
}

/** What stands against an invoice to the stored recipient: its block and the fields still missing. */
export function SalesOrderBillToWarnings({ billTo }: { billTo: SalesOrder['bill_to_customer'] }) {
  const { t } = useTranslation('sales')

  return (
    <>
      {billTo && isCustomerBlocked(billTo.block_level) && (
        <p role="alert" className="text-sm text-destructive">
          {t('orders.detail.billTo.blocked')}
          {billTo.block_reason ? `: ${billTo.block_reason}` : ''}
        </p>
      )}
      <PayerMissingHint missing={payerMissingFields(billTo)} />
    </>
  )
}
