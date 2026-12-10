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
      className='min-w-0 space-y-1 rounded-md border border-info/30 bg-info/10 px-2.5 py-1.5 text-xs text-info'
    >
      <p className='flex min-w-0 items-center gap-1.5 font-medium'>
        <Globe className='h-3.5 w-3.5 shrink-0' aria-hidden />
        <span className='min-w-0 break-words'>
          {t('orderHeader.onlineRequest', { date: formatDateShort(request.receivedAt) })}
        </span>
      </p>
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
