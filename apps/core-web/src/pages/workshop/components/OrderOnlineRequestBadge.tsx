import { useTranslation } from 'react-i18next'
import { Globe } from 'lucide-react'
import { formatDateShort } from '@/lib/format'
import type { WorkshopOrder } from '@/api/types'

/** AUT-1884: origin of an order that came from an accepted online booking request. */
export function OrderOnlineRequestBadge({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const request = order.onlineBookingRequest
  if (!request) return null

  return (
    <div
      data-testid='order-online-request'
      className='min-w-0 space-y-1 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs text-foreground'
    >
      <p className='flex min-w-0 items-center gap-1.5 font-medium'>
        <Globe className='h-3.5 w-3.5 shrink-0' aria-hidden />
        <span className='min-w-0 break-words'>
          {t('orderHeader.onlineRequest', { date: formatDateShort(request.receivedAt) })}
        </span>
      </p>
      {request.requester ? (
        <p className='break-words font-medium'>
          {t('orderHeader.onlineRequestRequester', {
            who: [request.requester.name, request.requester.phone].filter(Boolean).join(' · '),
          })}
        </p>
      ) : null}
      <p className='break-words'>
        {t('orderHeader.onlineRequestType', { type: request.appointmentTypeName })}
      </p>
      {request.message ? (
        <p className='break-words'>{t('orderHeader.onlineRequestMessage', { message: request.message })}</p>
      ) : null}
      {request.vehicleLabel ? (
        <p className='break-words'>{t('orderHeader.onlineRequestVehicle', { vehicle: request.vehicleLabel })}</p>
      ) : null}
    </div>
  )
}
