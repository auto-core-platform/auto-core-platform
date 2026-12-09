import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useUpdatePODeliveryDate } from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Input } from '@/components/ui/input'
import { canManagePurchaseOrders } from '@/features/actions/action-role-predicates'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { deliveryDayOf, isPurchaseOrderOverdue } from './purchase-order-delivery'

/** Sent date and expected delivery day of the order; the day stays editable until the order is completed. */
export function PurchaseOrderDeliveryFields({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const update = useUpdatePODeliveryDate()
  const [failedSaves, setFailedSaves] = useState(0)
  const day = deliveryDayOf(po)
  const editable = canManagePurchaseOrders(access) && po.status !== 'COMPLETED'

  const save = (value: string) => {
    update.mutate(
      { id: po.id, expectedDeliveryDate: value || null },
      {
        onSuccess: () => toast.success(t('purchaseOrders.delivery.saved')),
        onError: (error) => {
          setFailedSaves((count) => count + 1) // remounts the input with the stored day
          toast.error(getErrorMessage(error, t('purchaseOrders.delivery.failed')))
        },
      },
    )
  }

  return (
    <>
      <div>
        <div className="text-muted-foreground">{t('purchaseOrders.delivery.sentAt')}</div>
        <div className="font-medium" data-testid="purchase-order-sent-at">
          {po.sent_at ? formatDate(po.sent_at) : t('purchaseOrders.delivery.notSent')}
        </div>
      </div>
      <div>
        <label htmlFor="purchase-order-delivery-date" className="text-muted-foreground">
          {t('purchaseOrders.delivery.date')}
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {editable ? (
            <Input
              key={`${day}-${failedSaves}`}
              id="purchase-order-delivery-date"
              type="date"
              className="w-auto"
              defaultValue={day}
              disabled={update.isPending}
              onChange={(event) => save(event.target.value)}
            />
          ) : (
            <span id="purchase-order-delivery-date" className="font-medium">
              {day ? formatDate(`${day}T12:00:00Z`) : t('purchaseOrders.delivery.none')}
            </span>
          )}
          {isPurchaseOrderOverdue(po) ? <StatusBadge status="OVERDUE" /> : null}
        </div>
      </div>
    </>
  )
}
