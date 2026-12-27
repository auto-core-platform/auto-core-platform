import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatIsoDateOnly } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import type { DeliveryDayQuestion } from './purchase-order-delivery'

const QUESTION_TEXTS = {
  beforeOrder: 'purchaseOrders.delivery.beforeOrderDate',
  farAhead: 'purchaseOrders.delivery.farAhead',
} as const

/** AUT-3305: asks under the delivery day before a date that looks mistyped is stored. */
export function PurchaseOrderDeliveryQuestion({
  question,
  orderedAt,
  onConfirm,
  onDiscard,
}: {
  question: DeliveryDayQuestion
  orderedAt: string
  /** Missing when the day cannot be stored at all. */
  onConfirm?: () => void
  onDiscard: () => void
}) {
  const { t } = useTranslation('finance')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onConfirm?.()
  }
  return (
    <form className="mt-2 space-y-2" onSubmit={submit}>
      <p role="alert" className="text-sm font-medium text-warning">
        {t(QUESTION_TEXTS[question], { date: formatIsoDateOnly(viennaToday(new Date(orderedAt))) })}
      </p>
      <div className="flex flex-wrap gap-2">
        {onConfirm ? (
          <Button type="submit" size="sm" className="min-h-11">
            {t('purchaseOrders.delivery.confirm')}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={onDiscard}>
          {t('purchaseOrders.delivery.discard')}
        </Button>
      </div>
    </form>
  )
}
