import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** The optional workshop order of a booking: the customer's orders, plus the order already linked. */
export function LoanerBookingOrderField({
  label,
  customerId,
  orders,
  loading,
  value,
  linked,
  onChange,
}: {
  label?: string
  customerId: string | undefined
  orders: Array<{ id: string; order_number?: string | null }>
  loading: boolean
  value: string
  linked?: Pick<LoanerBooking, 'workshopOrderId' | 'workshopOrder'> | null
  onChange: (orderId: string) => void
}) {
  const { t } = useTranslation('workshop')
  const linkedId = linked?.workshopOrderId
  const linkedMissing = linkedId && !orders.some((order) => order.id === linkedId)

  return (
    <div className='space-y-2'>
      <Label htmlFor='booking-order-id'>{label ?? t('loaner.workshopOrderOptional')}</Label>
      <Select value={value || 'none'} onValueChange={(next) => onChange(next === 'none' ? '' : next)} disabled={!customerId}>
        <SelectTrigger id='booking-order-id' className='h-11'>
          <SelectValue placeholder={t('loaner.selectOrder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='none'>{t('loaner.noOrder')}</SelectItem>
          {linkedMissing ? (
            <SelectItem value={linkedId}>{linked?.workshopOrder?.orderNumber ?? linkedId}</SelectItem>
          ) : null}
          {orders.map((order) => (
            <SelectItem key={order.id} value={order.id}>
              {order.order_number ?? order.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {customerId && !loading && orders.length === 0 ? (
        <p className='text-xs text-muted-foreground'>{t('loaner.noOpenOrders')}</p>
      ) : null}
    </div>
  )
}
