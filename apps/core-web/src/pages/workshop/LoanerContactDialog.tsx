import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRecordLoanerContact } from '@/api/loaner-booking-contact'
import { getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { LoanerDialogShell } from './LoanerDialogShell'

/** "Angerufen, kommt um …": saved with time and person. */
export function LoanerContactDialog({ booking, onClose }: { booking: LoanerBooking | null; onClose: () => void }) {
  return booking ? <LoanerContactForm booking={booking} onClose={onClose} /> : null
}

function LoanerContactForm({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const record = useRecordLoanerContact()
  const [note, setNote] = useState('')

  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      await record.mutateAsync({ id: booking.id, note })
      toast.success(t('loaner.contact.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <LoanerDialogShell title={t('loaner.contact.action')} onClose={onClose}>
      <form className='space-y-4' onSubmit={save}>
        <p className='text-base text-muted-foreground md:text-sm'>{getLoanerBookingCustomerLabel(booking)}</p>
        <div className='space-y-2'>
          <Label htmlFor='loaner-contact-note'>{t('loaner.contact.note')}</Label>
          <Input
            id='loaner-contact-note'
            className='h-12 text-lg'
            maxLength={200}
            placeholder={t('loaner.contact.placeholder')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button type='button' variant='outline' className='h-11' data-action-exempt='ui-state' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type='submit' className='h-11 px-6 text-base' disabled={record.isPending}>
            {t('actions.save')}
          </Button>
        </DialogFooter>
      </form>
    </LoanerDialogShell>
  )
}
