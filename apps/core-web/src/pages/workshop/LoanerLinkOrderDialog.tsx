import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLoanerBooking } from '@/api/loaner-booking-update'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { LoanerBookingOrderField } from './LoanerBookingOrderField'
import { useBillableCustomerOrders } from './use-billable-customer-orders'

/** Adds or changes the workshop order of a car that is out. */
export function LoanerLinkOrderDialog({ booking, onClose }: { booking: LoanerBooking | null; onClose: () => void }) {
  return booking ? <LinkOrderForm booking={booking} onClose={onClose} /> : null
}

function LinkOrderForm({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerBooking()
  const { orders, loading } = useBillableCustomerOrders(booking.customerId)
  const [orderId, setOrderId] = useState(booking.workshopOrderId ?? '')
  const unchanged = orderId === (booking.workshopOrderId ?? '') ? t('loaner.linkOrder.unchanged') : null

  async function save() {
    try {
      await update.mutateAsync({ id: booking.id, data: { workshopOrderId: orderId || null } })
      toast.success(t('loaner.linkOrder.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.linkOrder.title')}</DialogTitle>
        </DialogHeader>
        <LoanerBookingOrderField
          label={t('loaner.linkOrder.field')}
          customerId={booking.customerId}
          orders={orders}
          loading={loading}
          value={orderId}
          linked={booking}
          onChange={setOrderId}
        />
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <div className='space-y-1'>
            <Button
              className='h-11 w-full'
              onClick={save}
              disabled={Boolean(unchanged) || update.isPending}
              aria-describedby={disabledReasonDescribedBy('link-order-unchanged', unchanged)}
              data-action-id={`loanerBooking.linkOrder.${booking.id}`}
            >
              {t('loaner.linkOrder.save')}
            </Button>
            <DisabledReason id='link-order-unchanged' reason={unchanged} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
