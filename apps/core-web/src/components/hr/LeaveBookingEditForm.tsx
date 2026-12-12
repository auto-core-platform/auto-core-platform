import { useState } from 'react'
import type { TFunction } from 'i18next'

import { type LeaveRequest, useUpdateLeave } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { getErrorMessage } from '@/lib/error-utils'
import { leaveErrorInterpolation } from './leave-booking-error'
import { Textarea } from '@/components/ui/textarea'

type LeaveBookingEditFormProps = {
  booking: LeaveRequest
  t: TFunction<'hr'>
  onCancel: () => void
  onSaved: () => void
}

/** Edit start, end and note of a BOOKED leave (PATCH /hr/leave/:id, same checks as booking). */
export function LeaveBookingEditForm({ booking, t, onCancel, onSaved }: LeaveBookingEditFormProps) {
  const updateLeave = useUpdateLeave()
  const [startOn, setStartOn] = useState(booking.startOn)
  const [endOn, setEndOn] = useState(booking.endOn)
  const [note, setNote] = useState(booking.note ?? '')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)
    try {
      await updateLeave.mutateAsync({ id: booking.id, data: { startOn, endOn, note: note.trim() } })
      onSaved()
    } catch (error) {
      setErrorMessage(getErrorMessage(error, t('leave.bookingSheet.updateFailed'), leaveErrorInterpolation(error)))
    }
  }

  return (
    <form onSubmit={handleSubmit} className='space-y-5' data-testid='leave-booking-edit-form'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor='leave-edit-start'>{t('leave.bookingSheet.start')}</Label>
          <Input id='leave-edit-start' type='date' value={startOn} onChange={(e) => setStartOn(e.target.value)} required />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='leave-edit-end'>{t('leave.bookingSheet.end')}</Label>
          <Input id='leave-edit-end' type='date' value={endOn} onChange={(e) => setEndOn(e.target.value)} required />
        </div>
      </div>
      <MissingHolidaysHint startOn={startOn} endOn={endOn} />
      <div className='space-y-2'>
        <Label htmlFor='leave-edit-note'>{t('leave.bookingSheet.note')}</Label>
        <Textarea
          id='leave-edit-note'
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          className='min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring'
          placeholder={t('leave.bookingSheet.notePlaceholder')}
        />
      </div>
      {errorMessage ? (
        <Alert variant='destructive'>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}
      <div className='flex gap-2'>
        <Button type='submit' disabled={updateLeave.isPending} className='max-sm:min-h-11'>
          {updateLeave.isPending ? t('leave.bookingSheet.saving') : t('leave.bookingSheet.save')}
        </Button>
        <Button type='button' variant='outline' onClick={onCancel} className='max-sm:min-h-11'>
          {t('leave.bookingSheet.cancelEdit')}
        </Button>
      </div>
    </form>
  )
}
