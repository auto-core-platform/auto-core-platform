import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PayerMissingHint } from '@/components/workshop/OrderPayerChoice'
import { PayerEditorForm } from '@/components/workshop/PayerEditorForm'
import { createSalesOrderBillToAction } from '@/features/actions/bill-to-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { payerMissingFields } from '@/features/workshop/order-payer'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

type Payer = { id: string; name: string } | null

function BillToEditor({ order, value, onDone }: { order: SalesOrder; value: Payer; onDone: () => void }) {
  const { t } = useTranslation('sales')
  const updateOrder = useUpdateSalesOrder()

  return (
    <PayerEditorForm
      orderId={order.id}
      customerId={order.customer_id}
      value={value}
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
        onDone()
      }}
      onError={(error) => toast.error(translateSalesApiError(t, error, 'errors.generic'))}
    />
  )
}

/** The stored recipient, with its invoicing block and the fields still missing for an invoice. */
function BillToSummary({ billTo, name }: { billTo: SalesOrder['bill_to_customer']; name: string | undefined }) {
  const { t } = useTranslation('sales')

  return (
    <>
      <div className="font-medium break-words" data-testid="sales-order-bill-to-value">
        {name ?? t('orders.detail.billTo.self')}
      </div>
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

/**
 * AUT-3337: who gets the invoice of the order. Changeable until there is an invoice; the draft has its own
 * recipient field.
 */
export function SalesOrderBillToCard(props: { order: SalesOrder; editable: boolean }) {
  const { order } = props
  // AUT-3368: a counter sale changes its recipient with "Rechnung mit Firmendaten", not here.
  const editable = props.editable && !order.customer?.is_walk_in
  const { t } = useTranslation('sales')
  const [editing, setEditing] = useState(false)
  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderBillToAction(t), [t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const startEditing = useCallback(() => setEditing(true), [])
  const runContext = useMemo(() => ({ startEditing }), [startEditing])
  const definitions = useMemo(() => (editable ? [action] : []), [editable, action])
  usePublishCurrentRecordActions('sales_order', record, definitions, runContext, access, order.order_number)

  const billTo = order.bill_to_customer
  const value: Payer = billTo ? { id: billTo.id, name: getCustomerDisplayName(billTo) ?? '' } : null

  return (
    <Card data-testid="sales-order-bill-to">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.billTo.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 px-4 pb-3 text-sm">
        {editing && editable ? (
          <BillToEditor order={order} value={value} onDone={() => setEditing(false)} />
        ) : (
          <>
            <BillToSummary billTo={billTo} name={value?.name} />
            {editable && (
              <RegistryActionButton
                action={action}
                record={record}
                runContext={runContext}
                access={access}
                size="sm"
                showIcon={false}
                className="h-auto min-h-11 max-w-full whitespace-normal sm:min-h-8"
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
