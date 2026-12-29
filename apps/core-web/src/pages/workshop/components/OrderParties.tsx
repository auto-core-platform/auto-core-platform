import { useActionAccess } from '@/features/actions/use-action-access'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { createOrderBillToAction } from '@/features/actions/bill-to-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { getErrorMessage } from '@/lib/error-utils'
import { PayerMissingHint } from '@/components/workshop/OrderPayerChoice'
import { PayerEditorForm } from '@/components/workshop/PayerEditorForm'
import { payerMissingFields } from '@/features/workshop/order-payer'

/** The order's payer when it differs from the customer: its id and display name, or null. */
export function getOrderBillTo(order: Pick<WorkshopOrder, 'bill_to_customer' | 'bill_to_customer_id'>) {
  if (!order.bill_to_customer_id) return null
  const billTo = order.bill_to_customer
  return { id: order.bill_to_customer_id, name: billTo ? (getCustomerDisplayName(billTo) ?? '') : '' }
}

type Payer = { id: string; name: string } | null

function OrderBillToEditor({ order, value, onDone }: { order: WorkshopOrder; value: Payer; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()

  return (
    <PayerEditorForm
      orderId={order.id}
      customerId={order.customer_id ?? undefined}
      value={value}
      pending={updateOrder.isPending}
      labels={{
        none: t('orderParties.none'),
        search: t('orderParties.search'),
        loading: t('orderParties.loading'),
        empty: t('orderParties.empty'),
        ariaLabel: t('orderParties.billTo'),
      }}
      exceptionLabel={t('orderParties.saveException')}
      onSave={async (next, exception) => {
        await updateOrder.mutateAsync({ id: order.id, billToCustomerId: next?.id ?? null, ...exception })
        toast.success(t('orderParties.saved'))
        onDone()
      }}
      onError={(error) => toast.error(getErrorMessage(error, t('orderParties.saveFailed')))}
    />
  )
}

/** Marks the ordering customer as "Auftraggeber" once the order has a different payer. */
export function OrderingCustomerLabel({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  if (!order.bill_to_customer_id) return null
  return <div className='text-muted-foreground'>{t('orderParties.orderingCustomer')}</div>
}

/** "Rechnungsempfänger festlegen / ändern" of the payer menu and of Cmd+K; null once the order is invoiced. */
export function useOrderBillToEntry(order: WorkshopOrder, startEditing: () => void): MenuEntry[] {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const editAction = useMemo(() => createOrderBillToAction(t), [t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(() => ({ startEditing }), [startEditing])
  const editable = isBillToEditable(order)
  const definitions = useMemo(() => (editable ? [editAction] : []), [editable, editAction])
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  if (!editable) return []
  const label = t(order.bill_to_customer_id ? 'orderParties.changeBillTo' : 'orderParties.set')
  return menuEntry(editAction, record, runContext, access).map((entry) => ({ ...entry, label }))
}

function isBillToEditable(order: WorkshopOrder): boolean {
  return order.status !== 'INVOICED' && !!order.customer_id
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

/** The payer that differs from the customer, or its editor; nothing while the customer pays. */
export function OrderBillToField({ order, editing, onDone }: { order: WorkshopOrder; editing: boolean; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const billTo = getOrderBillTo(order)

  if (editing && isBillToEditable(order)) {
    return (
      <div data-testid='order-bill-to'>
        <div className='text-muted-foreground'>{t('orderParties.billTo')}</div>
        <OrderBillToEditor order={order} value={billTo} onDone={onDone} />
      </div>
    )
  }
  return (
    <div className='empty:hidden' data-testid='order-bill-to'>
      {billTo && (
        <>
          <div className='text-muted-foreground'>{t('orderParties.billTo')}</div>
          <div className='font-medium' data-testid='order-bill-to-value'>{billTo.name}</div>
          <BillToBlockedWarning order={order} />
        </>
      )}
      {/* AUT-4623: without a separate payer the ordering customer pays. */}
      <PayerMissingHint missing={payerMissingFields(order.bill_to_customer_id ? order.bill_to_customer : order.customer)} />
    </div>
  )
}
