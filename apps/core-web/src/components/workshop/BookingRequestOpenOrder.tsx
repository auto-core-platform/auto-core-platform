import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { BookingRequestItem } from '@/api/online-booking'
import { formatDate } from '@/lib/format/display'

type OpenOrder = NonNullable<BookingRequestItem['openOrder']>

export function orderHref(orderId: string): string {
  return `/workshop/orders/${orderId}`
}

/** The live order of the requested plate, shown before staff decide. */
export function OpenOrderNotice({ order }: { order: OpenOrder | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!order) return null
  const text = order.scheduledStartAt
    ? t('bookingRequests.existingOrderOn', {
        orderNumber: order.orderNumber,
        date: formatDate(order.scheduledStartAt),
      })
    : t('bookingRequests.existingOrder', { orderNumber: order.orderNumber })
  return (
    <Link
      to={orderHref(order.id)}
      data-testid="booking-request-open-order"
      className="inline-flex min-h-11 items-center break-words rounded-md border border-primary/40 bg-primary/5 px-3 py-1 text-sm font-medium text-primary underline-offset-2 hover:underline md:min-h-0"
    >
      {text}
    </Link>
  )
}
