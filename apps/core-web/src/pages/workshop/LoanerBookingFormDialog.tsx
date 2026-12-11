import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoanerBookingOrderField } from './LoanerBookingOrderField'
import { LoanerOverlapAlert } from './loaner-overlap-conflict'
import { useLoanerBookingForm, type LoanerBookingFormTarget } from './use-loaner-booking-form'

export type { LoanerBookingFormTarget }

/** The booking dialog: the same fields to create a booking and to change a reserved one. */
export function LoanerBookingFormDialog({
  target,
  onClose,
}: {
  target: LoanerBookingFormTarget | null
  onClose: () => void
}) {
  return target ? <LoanerBookingFormContent target={target} onClose={onClose} /> : null
}

function LoanerBookingFormContent({ target, onClose }: { target: LoanerBookingFormTarget; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const form = useLoanerBookingForm(target, onClose)
  const { editing } = form

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{editing ? t('loaner.editBookingTitle') : t('loaner.newBookingTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label>{t('loaner.customer')}</Label>
            {editing ? (
              <p className='text-base font-medium md:text-sm'>{getLoanerBookingCustomerLabel(editing)}</p>
            ) : (
              <CustomerSearch value={form.customer} onChange={form.setCustomer} />
            )}
          </div>
          <LoanerBookingOrderField
            customerId={form.customerId}
            value={form.workshopOrderId}
            linked={editing}
            onChange={form.setWorkshopOrderId}
          />
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-2'>
              <Label htmlFor='booking-from'>{t('loaner.plannedFrom')}</Label>
              <Input
                id='booking-from'
                type='datetime-local'
                className='h-11'
                value={form.range.from}
                onChange={(event) => form.setFrom(event.target.value)}
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='booking-to'>{t('loaner.plannedTo')}</Label>
              <Input
                id='booking-to'
                type='datetime-local'
                className='h-11'
                value={form.range.to}
                onChange={(event) => form.setTo(event.target.value)}
              />
            </div>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='booking-notes'>{t('loaner.note.field')}</Label>
            <textarea
              id='booking-notes'
              className='flex min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm'
              placeholder={t('loaner.note.placeholder')}
              value={form.notes}
              onChange={(event) => form.setNotes(event.target.value)}
            />
          </div>
          {form.conflict ? <LoanerOverlapAlert conflict={form.conflict} /> : null}
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button className='h-11 px-6' onClick={form.save} disabled={form.pending}>
            {editing ? t('actions.save') : t('loaner.createBooking')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
