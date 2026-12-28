import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { AcceptBookingRequestPayload, BookingRequestItem } from '@/api/online-booking'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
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

/** AUT-3816: names both people and asks for a deliberate tick before a stranger's request joins the order. */
function OtherRequesterConfirm({
  customerName,
  requesterName,
  checked,
  onChange,
}: {
  customerName: string | null
  requesterName: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="mb-2 space-y-1 rounded-md border border-destructive/50 p-3 text-sm" data-testid="booking-request-other-requester">
      <p className="break-words font-medium">
        {customerName
          ? t('bookingRequests.attachOtherPerson', { customer: customerName, requester: requesterName })
          : t('bookingRequests.attachNoCustomer', { requester: requesterName })}
      </p>
      <div className="flex items-center gap-2">
        <Checkbox
          id="booking-request-other-requester"
          aria-required
          checked={checked}
          onCheckedChange={(value) => onChange(value === true)}
        />
        <Label htmlFor="booking-request-other-requester" className="flex min-h-11 flex-1 items-center font-normal">
          {t('bookingRequests.attachOtherConfirm')}
        </Label>
      </div>
    </div>
  )
}

/** Dialog body when the plate has a live order (AUT-1890): no customer or vehicle choice, the request joins that order. */
export function AttachForm({
  order,
  wishSlotStartAt,
  requesterName,
  pending,
  onCancel,
  onConfirm,
}: {
  order: OpenOrder
  wishSlotStartAt: string
  requesterName: string
  pending: boolean
  onCancel: () => void
  onConfirm: (payload: AcceptBookingRequestPayload) => void
}) {
  const { t } = useTranslation('workshop')
  const [confirmed, setConfirmed] = useState(false)
  const otherRequester = !order.requesterMatches
  const reason = otherRequester && !confirmed ? t('bookingRequests.attachOtherReason') : null
  const reasonId = 'booking-request-attach-reason'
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
      {otherRequester ? (
        <OtherRequesterConfirm
          customerName={order.customerName}
          requesterName={requesterName}
          checked={confirmed}
          onChange={setConfirmed}
        />
      ) : null}
      <DialogFooter className="gap-2">
        <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
          {t('bookingRequests.cancel')}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            className="max-md:min-h-11"
            disabled={pending || reason !== null}
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            onClick={() =>
              onConfirm({ attachToOrderId: order.id, ...(otherRequester ? { confirmOtherRequester: true } : {}) })
            }
          >
            {t('bookingRequests.attachConfirm')}
          </Button>
          <DisabledReason id={reasonId} reason={reason} className="text-center sm:text-right" />
        </div>
      </DialogFooter>
    </>
  )
}
