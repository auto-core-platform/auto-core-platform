import { useActionAccess } from '@/features/actions/use-action-access'
import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { CustomerBlockOverridePayload } from '@/components/customers/CustomerBlockOverrideControl'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import { Button } from '@/components/ui/button'
import { usePayerBlock } from '@/features/workshop/use-payer-block'
import type { WorkshopOrder } from '@/api/types'
import { createOrderBillToAction } from '@/features/actions/bill-to-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { getErrorMessage } from '@/lib/error-utils'
import { PayerMissingHint } from '@/components/workshop/OrderPayerChoice'
import { payerMissingFields } from '@/features/workshop/order-payer'

/** The order's payer when it differs from the customer: its id and display name, or null. */
export function getOrderBillTo(order: Pick<WorkshopOrder, 'bill_to_customer' | 'bill_to_customer_id'>) {
  if (!order.bill_to_customer_id) return null
  const billTo = order.bill_to_customer
  return { id: order.bill_to_customer_id, name: billTo ? (getCustomerDisplayName(billTo) ?? '') : '' }
}

/** Auftraggeber and Rechnungsempfänger as read-only lines, shown on the estimate. Nothing without a payer. */
export function OrderPartiesSummary({ order, customerName }: { order: WorkshopOrder; customerName: string }) {
  const { t } = useTranslation('workshop')
  const billTo = getOrderBillTo(order)
  if (!billTo) return null
  return (
    <dl className='grid grid-cols-1 gap-2 text-sm sm:grid-cols-2' data-testid='order-parties-summary'>
      <div>
        <dt className='text-muted-foreground'>{t('orderParties.orderingCustomer')}</dt>
        <dd className='font-medium' data-testid='order-parties-ordering'>{customerName}</dd>
      </div>
      <div>
        <dt className='text-muted-foreground'>{t('orderParties.billTo')}</dt>
        <dd className='font-medium' data-testid='order-parties-bill-to'>{billTo.name}</dd>
      </div>
    </dl>
  )
}

type Payer = { id: string; name: string } | null

function OrderBillToEditor({ order, value, onDone }: { order: WorkshopOrder; value: Payer; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()

  const payerBlock = usePayerBlock(order.id, order.customer_id ?? undefined)
  const [refused, setRefused] = useState<Payer>(null)

  const save = async (next: Payer, exception?: CustomerBlockOverridePayload) => {
    try {
      await updateOrder.mutateAsync({ id: order.id, billToCustomerId: next?.id ?? null, ...exception })
      toast.success(t('orderParties.saved'))
      onDone()
    } catch (error: unknown) {
      if (payerBlock.capture(error)) setRefused(next)
      else toast.error(getErrorMessage(error, t('orderParties.saveFailed')))
    }
  }

  const saveWithException = (event: FormEvent) => {
    event.preventDefault()
    void save(refused, payerBlock.override.payloadFor(true))
  }

  return (
    <form className='space-y-2' onSubmit={saveWithException}>
    <BillToCustomerPicker
      value={value}
      excludeId={order.customer_id ?? undefined}
      disabled={updateOrder.isPending}
      onChange={(next) => void save(next)}
      labels={{
        none: t('orderParties.none'),
        search: t('orderParties.search'),
        loading: t('orderParties.loading'),
        empty: t('orderParties.empty'),
        clear: t('orderParties.clear'),
        ariaLabel: t('orderParties.billTo'),
      }}
    />
    <PayerBlockNotice block={payerBlock} offerPicker={false} />
    {payerBlock.refusal && payerBlock.override.overrideEnabled && (
      <Button type='submit' className='min-h-11' disabled={updateOrder.isPending}>
        {t('orderParties.saveException')}
      </Button>
    )}
    </form>
  )
}

/** Marks the ordering customer as "Auftraggeber" once the order has a different payer. */
export function OrderingCustomerLabel({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  if (!order.bill_to_customer_id) return null
  return <div className='text-muted-foreground'>{t('orderParties.orderingCustomer')}</div>
}

function useOrderBillToAction(order: WorkshopOrder, startEditing: () => void) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const editAction = useMemo(() => createOrderBillToAction(t), [t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(() => ({ startEditing }), [startEditing])
  const editable = order.status !== 'INVOICED' && !!order.customer_id
  const definitions = useMemo(() => (editable ? [editAction] : []), [editable, editAction])
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  return { editAction, record, runContext, access, editable }
}

/** Warns when the payer is blocked for invoicing; finalisation is refused for it. */
function BillToBlockedWarning({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const billTo = order.bill_to_customer
  if (!billTo || !isCustomerBlocked(billTo.block_level)) return null
  return (
    <div role='alert' className='text-sm text-destructive' data-testid='order-bill-to-blocked'>
      {t('orderParties.billToBlocked')}
      {billTo.block_reason ? `: ${billTo.block_reason}` : ''}
    </div>
  )
}

/** The payer of the order: shown when set, editable until the order is invoiced. Without a payer nothing shows until asked. */
export function OrderBillToField({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const [editing, setEditing] = useState(false)
  const billTo = getOrderBillTo(order)
  const startEditing = useCallback(() => setEditing(true), [])
  const { editAction, record, runContext, access, editable } = useOrderBillToAction(order, startEditing)

  if (editing && editable) {
    return (
      <div data-testid='order-bill-to'>
        <div className='text-muted-foreground'>{t('orderParties.billTo')}</div>
        <OrderBillToEditor order={order} value={billTo} onDone={() => setEditing(false)} />
      </div>
    )
  }
  if (!billTo && !editable) return null

  return (
    <div data-testid='order-bill-to'>
      {billTo && (
        <>
          <div className='text-muted-foreground'>{t('orderParties.billTo')}</div>
          <div className='font-medium' data-testid='order-bill-to-value'>{billTo.name}</div>
          <BillToBlockedWarning order={order} />
        </>
      )}
      {/* AUT-4623: without a separate payer the ordering customer pays. */}
      <PayerMissingHint missing={payerMissingFields(order.bill_to_customer_id ? order.bill_to_customer : order.customer)} />
      {editable && (
        <RegistryActionButton
          action={editAction}
          record={record}
          runContext={runContext}
          access={access}
          size='sm'
          showIcon={false}
          label={billTo ? t('orderParties.change') : t('orderParties.set')}
          className='mt-1 min-h-11 sm:min-h-8'
        />
      )}
    </div>
  )
}
