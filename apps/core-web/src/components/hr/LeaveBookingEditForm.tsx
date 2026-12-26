import { useState } from 'react'
import type { TFunction } from 'i18next'

import type { LeaveRequest } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { LeaveDateRangeFields } from '@/components/hr/LeaveDateRangeFields'
import { LeavePlannedOrdersHint } from '@/components/hr/LeavePlannedOrdersHint'
import { LeaveYearSplitHint } from '@/components/hr/LeaveYearSplitHint'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { getErrorMessage } from '@/lib/error-utils'
import { leaveErrorInterpolation } from './leave-booking-error'
import { splitLeaveRangeByYear } from './leave-edit-split'
import { type LeaveEditSaveResult, useLeaveEditSave } from './useLeaveEditSave'
import { useLeavePlannedOrders } from './useLeavePlannedOrders'
import { Textarea } from '@/components/ui/textarea'

type LeaveBookingEditFormProps = {
  booking: LeaveRequest
  timezone: string
  t: TFunction<'hr'>
  onCancel: () => void
  onSaved: () => void
}

const SAVE_REASON_ID = 'leave-edit-save-reason'

function saveFailureMessage(result: Extract<LeaveEditSaveResult, { ok: false }>, t: TFunction<'hr'>): string {
  const base = getErrorMessage(result.error, t('leave.bookingSheet.updateFailed'), leaveErrorInterpolation(result.error))
  if (result.rolledBack === undefined) return base
  return `${base} ${t(result.rolledBack ? 'leave.bookingSheet.splitRolledBack' : 'leave.bookingSheet.splitNotRolledBack')}`
}

function saveLabelKey(isPending: boolean, splits: boolean) {
  if (isPending) return 'leave.bookingSheet.saving'
  return splits ? 'leave.bookingSheet.saveAndSplit' : 'leave.bookingSheet.save'
}

function LeaveEditError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Alert variant='destructive'>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function LeaveEditNoteField({ note, onChange, t }: { note: string; onChange: (value: string) => void; t: TFunction<'hr'> }) {
  return (
    <div className='space-y-2'>
      <Label htmlFor='leave-edit-note'>{t('leave.bookingSheet.note')}</Label>
      <Textarea
        id='leave-edit-note'
        value={note}
        maxLength={500}
        aria-describedby='leave-edit-note-hint'
        onChange={(e) => onChange(e.target.value)}
        className='min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring'
        placeholder={t('leave.bookingSheet.notePlaceholder')}
      />
      <p id='leave-edit-note-hint' className='text-sm text-muted-foreground'>
        {t('leave.bookingSheet.noteVisibilityHint')}
      </p>
    </div>
  )
}

function LeaveEditActions({
  saveLabel,
  disabled,
  reason,
  onCancel,
  t,
}: {
  saveLabel: string
  disabled: boolean
  reason: string | null
  onCancel: () => void
  t: TFunction<'hr'>
}) {
  return (
    <div className='space-y-2'>
      <div className='flex gap-2'>
        <Button type='submit' disabled={disabled} aria-describedby={disabledReasonDescribedBy(SAVE_REASON_ID, reason)} className='max-sm:min-h-11'>
          {saveLabel}
        </Button>
        <Button type='button' variant='outline' onClick={onCancel} className='max-sm:min-h-11'>
          {t('leave.bookingSheet.cancelEdit')}
        </Button>
      </div>
      <DisabledReason id={SAVE_REASON_ID} reason={reason} />
    </div>
  )
}

/** Edit start, end and note of a BOOKED leave: same date rules and hints as the booking dialog. */
export function LeaveBookingEditForm({ booking, timezone, t, onCancel, onSaved }: LeaveBookingEditFormProps) {
  const { save, isPending, canSplit } = useLeaveEditSave(booking)
  const [startOn, setStartOn] = useState(booking.startOn)
  const [endOn, setEndOn] = useState(booking.endOn)
  const [note, setNote] = useState(booking.note ?? '')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const endBeforeStart = Boolean(startOn && endOn && endOn < startOn)
  const splits = canSplit && splitLeaveRangeByYear(startOn, endOn).length > 1
  const planned = useLeavePlannedOrders(booking.employeeId, startOn, endOn, timezone, !endBeforeStart)
  const saveLabel = t(saveLabelKey(isPending, splits))

  const handleStartChange = (value: string) => {
    setStartOn(value)
    if (value && endOn && endOn < value) setEndOn(value)
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)
    if (endBeforeStart) return
    const result = await save({ startOn, endOn, note: note.trim() })
    if (result.ok) onSaved()
    else setErrorMessage(saveFailureMessage(result, t))
  }

  return (
    <form onSubmit={handleSubmit} className='space-y-5' data-testid='leave-booking-edit-form'>
      <LeaveDateRangeFields
        idPrefix='leave-edit'
        startOn={startOn}
        endOn={endOn}
        invalid={endBeforeStart}
        onStartChange={handleStartChange}
        onEndChange={setEndOn}
        t={t}
      />
      <LeaveYearSplitHint startOn={startOn} endOn={endOn} />
      <MissingHolidaysHint startOn={startOn} endOn={endOn} />
      <LeavePlannedOrdersHint name={booking.employee?.name ?? ''} state={planned} />
      <LeaveEditNoteField note={note} onChange={setNote} t={t} />
      <LeaveEditError message={errorMessage} />
      <LeaveEditActions
        saveLabel={saveLabel}
        disabled={isPending || endBeforeStart}
        reason={endBeforeStart ? t('leave.bookingSheet.saveBlocked') : null}
        onCancel={onCancel}
        t={t}
      />
    </form>
  )
}
