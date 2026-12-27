import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useUpdatePODeliveryDate } from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DateField } from '@/components/ui/date-field'
import { canUpdatePurchaseOrder } from '@/features/actions/action-role-predicates'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { PurchaseOrderDeliveryQuestion } from './PurchaseOrderDeliveryQuestion'
import {
  deliveryDayOf,
  deliveryDayQuestion,
  isPlausibleDeliveryDay,
  isPurchaseOrderOverdue,
  type DeliveryDayQuestion,
} from './purchase-order-delivery'

/** Orders sent before `sent_at` existed have none: only a draft is "not sent yet". */
function sentAtLabel(po: PurchaseOrder, notSent: string) {
  if (po.sent_at) return formatDate(po.sent_at)
  return po.status === 'DRAFT' ? notSent : '–'
}

/** Sent date and expected delivery day of the order; the day stays editable until the order is completed. */
export function PurchaseOrderDeliveryFields({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const update = useUpdatePODeliveryDate()
  const [failedSaves, setFailedSaves] = useState(0)
  const day = deliveryDayOf(po)
  const editable = canUpdatePurchaseOrder(access) && po.status !== 'COMPLETED' && po.status !== 'CANCELLED'

  // The field reports only complete dates (typed or picked) or an empty value; a cleared field is saved on blur.
  // The blur asks the input's text, not `value`: a short date is completed in that same blur, and unreadable text stays.
  const [value, setValue] = useState(day)
  // A day that looks mistyped waits under the field until it is confirmed or discarded (AUT-3305).
  const [asked, setAsked] = useState<DeliveryDayQuestion | null>(null)
  const [isUnread, setIsUnread] = useState(false)
  useEffect(() => {
    setValue(day)
    setAsked(null)
  }, [day, failedSaves])
  const commit = (next: string) => {
    setAsked(null)
    if (next === day) return
    const question = deliveryDayQuestion(next, po.createdAt)
    if (question) setAsked(question)
    else save(next)
  }

  const save = (next: string, confirmed?: boolean) => {
    update.mutate(
      { id: po.id, expectedDeliveryDate: next || null, ...(confirmed ? { confirmDeliveryDate: true } : {}) },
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
          {sentAtLabel(po, t('purchaseOrders.delivery.notSent'))}
        </div>
      </div>
      <div>
        <label htmlFor="purchase-order-delivery-date" className="text-muted-foreground">
          {t('purchaseOrders.delivery.date')}
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {editable ? (
            <div className="w-44" onBlur={(event) => event.target instanceof HTMLInputElement && event.target.value === '' && commit('')}>
              <DateField
                id="purchase-order-delivery-date"
                className="w-auto"
                value={value}
                onChange={(next) => {
                  setValue(next)
                  if (next) commit(next)
                  else setAsked(null)
                }}
                onInvalidChange={setIsUnread}
              />
            </div>
          ) : (
            <span id="purchase-order-delivery-date" className="font-medium">
              {day ? formatDate(`${day}T12:00:00Z`) : t('purchaseOrders.delivery.none')}
            </span>
          )}
          {isPurchaseOrderOverdue(po) ? <StatusBadge status="OVERDUE" /> : null}
        </div>
        {editable && asked && !isUnread ? (
          <PurchaseOrderDeliveryQuestion
            question={asked}
            orderedAt={po.createdAt}
            // The API stores no day before 2000, even a confirmed one: only the reason and "discard" are offered.
            onConfirm={
              isPlausibleDeliveryDay(value)
                ? () => {
                    setAsked(null)
                    save(value, true)
                  }
                : undefined
            }
            onDiscard={() => {
              setAsked(null)
              setValue(day)
            }}
          />
        ) : null}
      </div>
    </>
  )
}
