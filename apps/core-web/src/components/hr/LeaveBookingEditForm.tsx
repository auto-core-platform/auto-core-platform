import { useState } from 'react'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import type { LeaveRequest } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { LeaveBookingPreview, useLeaveBookingPreview } from '@/components/hr/LeaveBookingPreview'
import { LeaveDateRangeFields } from '@/components/hr/LeaveDateRangeFields'
import { LeaveTypeField } from '@/components/hr/LeaveTypeField'
import { LeavePlannedOrdersHint } from '@/components/hr/LeavePlannedOrdersHint'
import { LeaveYearSplitHint } from '@/components/hr/LeaveYearSplitHint'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { type LeaveDayPart, LeaveDayPartField } from './leave-day-part'
import { leaveErrorInterpolation } from './leave-booking-error'
import { splitLeaveRangeByYear } from './leave-edit-split'
import { type LeaveEditSaveResult, useLeaveEditSave } from './useLeaveEditSave'
import { useLeavePlannedOrders } from './useLeavePlannedOrders'
import { Textarea } from '@/components/ui/textarea'

type LeaveBookingEditFormProps = {
  booking: LeaveRequest
  employeeName: string
  averageWorkdayMinutes: number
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

/** Day part for a single day; a longer range says before saving that a booked half day is lost. */
function LeaveEditDayPart({
  booked,
  startOn,
  endOn,
  value,
  onChange,
  t,
}: {
  booked: LeaveDayPart
  startOn: string
  endOn: string
  value: LeaveDayPart
  onChange: (value: LeaveDayPart) => void
  t: TFunction<'hr'>
}) {
  if (!startOn || !endOn) return null
  if (startOn === endOn) return <LeaveDayPartField value={value} onChange={onChange} t={t} />
  if (booked === 'FULL' || endOn < startOn) return null
  return (
    <Alert data-testid='leave-half-day-lost'>
      <AlertDescription>{t('leave.bookingSheet.halfDayLost')}</AlertDescription>
    </Alert>
  )
}

function editBlockReason(endBeforeStart: boolean, rangeBlocked: boolean, t: TFunction<'hr'>): string | null {
  if (endBeforeStart) return t('leave.bookingSheet.saveBlocked')
  return rangeBlocked ? t('leave.bookingSheet.blocked.range') : null
}

/** The edited fields, starting from the booking; the end follows a start set behind it. */
function useLeaveEditDraft(booking: LeaveRequest) {
  const [startOn, setStartOn] = useState(booking.startOn)
  const [endOn, setEndOn] = useState(booking.endOn)
  const [note, setNote] = useState(booking.note ?? '')
  // A masked (ABSENT) booking has no type to change.
  const [leaveType, setLeaveType] = useState(booking.leaveType === 'ABSENT' ? undefined : booking.leaveType)
  const [dayPart, setDayPart] = useState<LeaveDayPart>(booking.dayPart)

  const handleStartChange = (value: string) => {
    setStartOn(value)
    if (value && endOn && endOn < value) setEndOn(value)
  }

  return { startOn, endOn, note, leaveType, dayPart, setEndOn, setNote, setLeaveType, setDayPart, handleStartChange }
}

/** Saves the edit; a failure stays in the form, a success is confirmed with person and new range. */
function useLeaveEditSubmit({
  save,
  blocked,
  input,
  employeeName,
  onSaved,
  t,
}: {
  save: ReturnType<typeof useLeaveEditSave>['save']
  blocked: boolean
  input: Parameters<ReturnType<typeof useLeaveEditSave>['save']>[0]
  employeeName: string
  onSaved: () => void
  t: TFunction<'hr'>
}) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)
    if (blocked) return
    const result = await save({ ...input, note: input.note.trim() })
    if (!result.ok) {
      setErrorMessage(saveFailureMessage(result, t))
      return
    }
    const range = `${formatIsoDateOnly(input.startOn)}–${formatIsoDateOnly(input.endOn)}`
    toast.success(t('leave.bookingSheet.updated', { name: employeeName, range }))
    onSaved()
  }

  return { errorMessage, handleSubmit }
}

/** Edit type, range, day part and note of a leave: same fields, preview and hints as the booking dialog. */
export function LeaveBookingEditForm({ booking, employeeName, averageWorkdayMinutes, timezone, t, onCancel, onSaved }: LeaveBookingEditFormProps) {
  const { save, isPending, canSplit } = useLeaveEditSave(booking)
  const { startOn, endOn, note, leaveType, dayPart, setEndOn, setNote, setLeaveType, setDayPart, handleStartChange } =
    useLeaveEditDraft(booking)

  const endBeforeStart = Boolean(startOn && endOn && endOn < startOn)
  const splits = canSplit && splitLeaveRangeByYear(startOn, endOn).length > 1
  const planned = useLeavePlannedOrders(booking.employeeId, startOn, endOn, timezone, !endBeforeStart)
  const saveLabel = t(saveLabelKey(isPending, splits))
  const previewState = useLeaveBookingPreview(
    { employeeId: booking.employeeId, startOn, endOn, leaveType: leaveType ?? 'ABSENT', dayPart },
    { isManager: true, active: true, averageWorkdayMinutes, excludeLeaveId: booking.id },
  )
  const blockReason = editBlockReason(endBeforeStart, previewState.blocked, t)

  const { errorMessage, handleSubmit } = useLeaveEditSubmit({
    save,
    blocked: blockReason !== null,
    input: { startOn, endOn, note, leaveType, dayPart },
    employeeName,
    onSaved,
    t,
  })

  return (
    <form onSubmit={handleSubmit} className='space-y-5' data-testid='leave-booking-edit-form'>
      {leaveType ? <LeaveTypeField value={leaveType} onChange={setLeaveType} t={t} /> : null}
      <LeaveDateRangeFields
        idPrefix='leave-edit'
        startOn={startOn}
        endOn={endOn}
        invalid={endBeforeStart}
        onStartChange={handleStartChange}
        onEndChange={setEndOn}
        t={t}
      />
      <LeaveEditDayPart booked={booking.dayPart} startOn={startOn} endOn={endOn} value={dayPart} onChange={setDayPart} t={t} />
      <LeaveBookingPreview state={previewState} />
      <LeaveYearSplitHint startOn={startOn} endOn={endOn} />
      <MissingHolidaysHint startOn={startOn} endOn={endOn} previewYear={previewState.preview?.missingHolidayYear} />
      <LeavePlannedOrdersHint name={employeeName} state={planned} />
      <LeaveEditNoteField note={note} onChange={setNote} t={t} />
      <LeaveEditError message={errorMessage} />
      <LeaveEditActions
        saveLabel={saveLabel}
        disabled={isPending || blockReason !== null}
        reason={blockReason}
        onCancel={onCancel}
        t={t}
      />
    </form>
  )
}
