import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { formatDate } from '@/lib/format/display'

type CancelledOrder = Pick<WorkshopOrder, 'status' | 'cancelled_at' | 'cancelledByName' | 'cancel_reason' | 'cancel_note'>

/** AUT-4028: "Storniert am … von … · Grund" under the order number. */
export function OrderCancelledLine({ order }: { order: CancelledOrder }) {
  const { t } = useTranslation('workshop')
  if (order.status !== 'CANCELLED' || !order.cancelled_at) return null
  const date = formatDate(order.cancelled_at)
  const who = order.cancelledByName
    ? t('cancelUndo.cancelledBy', { date, name: order.cancelledByName })
    : t('cancelUndo.cancelledOn', { date })
  const why = [order.cancel_reason ? t(`cancelUndo.reasons.${order.cancel_reason}`) : null, order.cancel_note]
  return (
    <p className="break-words text-sm text-muted-foreground" data-testid="order-cancelled-line">
      {[who, ...why].filter(Boolean).join(' · ')}
    </p>
  )
}
