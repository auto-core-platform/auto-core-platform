import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { PurchaseOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DateField } from '@/components/ui/date-field'
import { canUpdatePurchaseOrder } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format'
import { PurchaseOrderDeliveryQuestion } from './PurchaseOrderDeliveryQuestion'
import { deliveryDayOf, isPurchaseOrderOverdue } from './purchase-order-delivery'
import { useDeliveryDateEditor } from './use-delivery-date-editor'

function DeliveryDateInput({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation('finance')
  const editor = useDeliveryDateEditor(po)
  return (
    <>
      <div className="w-44 sm:w-42" onBlur={(event) => event.target instanceof HTMLInputElement && event.target.value === '' && editor.commit('')}>
        <DateField
          id="purchase-order-delivery-date"
          aria-label={t('purchaseOrders.delivery.date')}
          className="w-auto"
          value={editor.value}
          onChange={editor.change}
          onInvalidChange={editor.setIsUnread}
        />
      </div>
      {editor.question ? (
        <div className="order-last basis-full">
          <PurchaseOrderDeliveryQuestion
            question={editor.question}
            orderedAt={po.createdAt}
            onConfirm={editor.confirm}
            onDiscard={editor.discard}
          />
        </div>
      ) : null}
    </>
  )
}

/** The day stays editable until the order is completed or cancelled. */
export const canEditDeliveryDate = (access: Access, po: PurchaseOrder) =>
  canUpdatePurchaseOrder(access) && po.status !== 'COMPLETED' && po.status !== 'CANCELLED'

/** Expected delivery day with the overdue marker. */
export function PurchaseOrderDeliveryDateField({ po }: { po: PurchaseOrder }) {
  const access = useAccess()
  const day = deliveryDayOf(po)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEditDeliveryDate(access, po) ? (
        <DeliveryDateInput po={po} />
      ) : (
        <span id="purchase-order-delivery-date">{day ? formatDate(`${day}T12:00:00Z`) : null}</span>
      )}
      {isPurchaseOrderOverdue(po) ? <StatusBadge status="OVERDUE" /> : null}
    </div>
  )
}
