import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import type { CustomerBlockOverridePayload } from '@/components/customers/CustomerBlockOverrideControl'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PayerMissingHint } from '@/components/workshop/OrderPayerChoice'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import { createSalesOrderBillToAction } from '@/features/actions/bill-to-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { payerMissingFields } from '@/features/workshop/order-payer'
import { usePayerBlock } from '@/features/workshop/use-payer-block'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

type Payer = { id: string; name: string } | null

function BillToEditor({ order, value, onDone }: { order: SalesOrder; value: Payer; onDone: () => void }) {
  const { t } = useTranslation('sales')
  const updateOrder = useUpdateSalesOrder()
  const payerBlock = usePayerBlock(order.id, order.customer_id)
  const [refused, setRefused] = useState<Payer>(null)

  const save = async (next: Payer, exception?: CustomerBlockOverridePayload) => {
    try {
      await updateOrder.mutateAsync({ id: order.id, data: { billToCustomerId: next?.id ?? null, ...exception } })
      toast.success(t('orders.detail.billTo.saved'))
      onDone()
    } catch (error: unknown) {
      if (payerBlock.capture(error)) setRefused(next)
      else toast.error(translateSalesApiError(t, error, 'errors.generic'))
    }
  }

  const saveWithException = (event: FormEvent) => {
    event.preventDefault()
    void save(refused, payerBlock.override.payloadFor(true))
  }

  return (
    <form className="space-y-2" onSubmit={saveWithException}>
      <BillToCustomerPicker
        value={value}
        excludeId={order.customer_id}
        disabled={updateOrder.isPending}
        onChange={(next) => void save(next)}
        labels={{
          none: t('orders.detail.billTo.self'),
          search: t('orders.detail.billTo.search'),
          loading: t('orders.detail.billTo.loading'),
          empty: t('orders.detail.billTo.empty'),
          clear: t('orders.detail.billTo.clear'),
          ariaLabel: t('orders.detail.billTo.title'),
        }}
      />
      <PayerBlockNotice block={payerBlock} offerPicker={false} />
      {payerBlock.refusal && payerBlock.override.overrideEnabled && (
        <Button type="submit" className="min-h-11" disabled={updateOrder.isPending}>
          {t('orders.detail.billTo.saveException')}
        </Button>
      )}
    </form>
  )
}

/**
 * AUT-3337: who gets the invoice of the order. Changeable until there is an invoice; the draft has its own
 * recipient field.
 */
export function SalesOrderBillToCard({ order, editable }: { order: SalesOrder; editable: boolean }) {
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
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.billTo.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {editing && editable ? (
          <BillToEditor order={order} value={value} onDone={() => setEditing(false)} />
        ) : (
          <>
            <div className="font-medium break-words" data-testid="sales-order-bill-to-value">
              {value ? value.name : t('orders.detail.billTo.self')}
            </div>
            {billTo && isCustomerBlocked(billTo.block_level) && (
              <p role="alert" className="text-sm text-destructive">
                {t('orders.detail.billTo.blocked')}
                {billTo.block_reason ? `: ${billTo.block_reason}` : ''}
              </p>
            )}
            <PayerMissingHint missing={payerMissingFields(billTo)} />
            {editable && (
              <RegistryActionButton
                action={action}
                record={record}
                runContext={runContext}
                access={access}
                size="sm"
                showIcon={false}
                className="min-h-11 sm:min-h-8"
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
