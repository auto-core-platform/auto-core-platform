import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { AcceptBookingRequestPayload, BookingRequestItem } from '@/api/online-booking'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { formatDate, formatDateTime } from '@/lib/format/display'

type OpenOrder = NonNullable<BookingRequestItem['openOrder']>

export function orderHref(orderId: string): string {
  return `/workshop/orders/${orderId}`
}

/** The live order of the requested plate, shown before staff decide. */
export function OpenOrderNotice({ order }: { order: Pick<OpenOrder, 'id' | 'orderNumber' | 'scheduledStartAt'> | null | undefined }) {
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

/** Dialog body when the plate has a live order (AUT-1890): no customer or vehicle choice, the request joins that order. */
export function AttachForm({
  order,
  wishSlotStartAt,
  pending,
  onCancel,
  onConfirm,
}: {
  order: OpenOrder
  wishSlotStartAt: string
  pending: boolean
  onCancel: () => void
  onConfirm: (payload: AcceptBookingRequestPayload) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <OpenOrderNotice order={order} />
      <p className="text-sm" data-testid="booking-request-attach-release">
        {order.scheduledStartAt
          ? t('bookingRequests.attachReleased', {
              orderSlot: formatDateTime(order.scheduledStartAt),
              wishSlot: formatDateTime(wishSlotStartAt),
            })
          : t('bookingRequests.attachReleasedNoSlot', { wishSlot: formatDateTime(wishSlotStartAt) })}
      </p>
      <DialogFooter className="gap-2">
        <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
          {t('bookingRequests.cancel')}
        </Button>
        <Button className="max-md:min-h-11" disabled={pending} onClick={() => onConfirm({ attachToOrderId: order.id })}>
          {t('bookingRequests.attachConfirm')}
        </Button>
      </DialogFooter>
    </>
  )
}
