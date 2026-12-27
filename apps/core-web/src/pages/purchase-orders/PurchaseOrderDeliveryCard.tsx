import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { PurchaseOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DateField } from '@/components/ui/date-field'
import { canUpdatePurchaseOrder } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format'
import { PurchaseOrderDeliveryQuestion } from './PurchaseOrderDeliveryQuestion'
import { deliveryDayOf, isPurchaseOrderOverdue } from './purchase-order-delivery'
import { useDeliveryDateEditor } from './use-delivery-date-editor'

/** Orders sent before `sent_at` existed have none: only a draft is "not sent yet". */
function sentAtLabel(po: PurchaseOrder, notSent: string) {
  if (po.sent_at) return formatDate(po.sent_at)
  return po.status === 'DRAFT' ? notSent : '–'
}

/** Sent date and expected delivery day of the order; the day stays editable until the order is completed. */
export function PurchaseOrderDeliveryFields({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const day = deliveryDayOf(po)
  const editable = canUpdatePurchaseOrder(access) && po.status !== 'COMPLETED' && po.status !== 'CANCELLED'
  const editor = useDeliveryDateEditor(po)

  return (
    <>
      <div>
        <div className="text-muted-foreground">{t('purchaseOrders.delivery.sentAt')}</div>
        <div className="font-medium" data-testid="purchase-order-sent-at">
          {sentAtLabel(po, t('purchaseOrders.delivery.notSent'))}
        </div>
      </div>
      <div>
        <label htmlFor="purchase-order-delivery-date" className="text-muted-foreground">
          {t('purchaseOrders.delivery.date')}
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {editable ? (
            <div className="w-44" onBlur={(event) => event.target instanceof HTMLInputElement && event.target.value === '' && editor.commit('')}>
              <DateField
                id="purchase-order-delivery-date"
                className="w-auto"
                value={editor.value}
                onChange={editor.change}
                onInvalidChange={editor.setIsUnread}
              />
            </div>
          ) : (
            <span id="purchase-order-delivery-date" className="font-medium">
              {day ? formatDate(`${day}T12:00:00Z`) : t('purchaseOrders.delivery.none')}
            </span>
          )}
          {isPurchaseOrderOverdue(po) ? <StatusBadge status="OVERDUE" /> : null}
        </div>
        {editable && editor.question ? (
          <PurchaseOrderDeliveryQuestion
            question={editor.question}
            orderedAt={po.createdAt}
            onConfirm={editor.confirm}
            onDiscard={editor.discard}
          />
        ) : null}
      </div>
    </>
  )
}
