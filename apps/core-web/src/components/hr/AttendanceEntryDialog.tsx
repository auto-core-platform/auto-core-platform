import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type AttendanceEvent,
  useCancelAttendanceEvent,
  useCorrectAttendanceEvent,
  usePunchEmployeeClock,
} from '@/api/hr'
import type { components } from '@/api/generated/openapi'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DateField, reportInvalidDateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'
import { entryDialogTitle, entrySuccessMessage, originalEntryLine } from './attendance-entry-summary'
import { AttendanceShiftForm } from './AttendanceShiftForm'
import { EntryNotices, useEntryNotices } from './AttendanceEntryExtras'
import { isDraftComplete, isOccurredAtInFuture, todayInZone, toLocalParts, toOccurredAt, type AttendanceEntryDraft } from './attendance-entry-form'

type AttendanceEventType = components['schemas']['AttendanceEventType']

const EVENT_TYPES: readonly AttendanceEventType[] = ['CLOCK_IN', 'PAUSE', 'DOCTOR', 'CLOCK_OUT']

export type AttendanceEntryTarget =
  | { mode: 'add'; employeeId: string; day: string }
  | { mode: 'correct'; event: AttendanceEvent }
  | { mode: 'cancel'; event: AttendanceEvent; partner?: AttendanceEvent | null }
  | { mode: 'shift'; employeeId: string; day: string }

type EntryFormTarget = Exclude<AttendanceEntryTarget, { mode: 'shift' }>

type AttendanceEntryDialogProps = {
  target: AttendanceEntryTarget | null
  timezone: string
  /** Entries of the shown day, to find a replacement row after "already corrected". */
  dayEvents?: readonly AttendanceEvent[]
  /** Employee id → display name, so the dialog and its toast name the person. */
  employeeNames?: ReadonlyMap<string, string>
  onRetarget?: (target: AttendanceEntryTarget) => void
  onClose: () => void
}

function initialDraft(target: EntryFormTarget, timezone: string): AttendanceEntryDraft {
  if (target.mode === 'add') return { type: 'CLOCK_OUT', date: target.day, time: '', reason: '' }
  const { date, time } = toLocalParts(target.event.occurredAt, timezone)
  return { type: target.event.type, date, time, reason: '' }
}

/**
 * One dialog for the three manager actions on a time record: add a missing entry with time and note, correct an
 * entry (saved as a new linked entry) or cancel it with a reason. Originals stay in the history.
 */
export function AttendanceEntryDialog({ target, timezone, dayEvents = [], employeeNames, onRetarget, onClose }: AttendanceEntryDialogProps) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md' data-testid='attendance-entry-dialog' aria-describedby={undefined}>
        {target?.mode === 'shift' ? (
          <AttendanceShiftForm employeeId={target.employeeId} day={target.day} timezone={timezone} onClose={onClose} />
        ) : target ? (
          <EntryForm key={`${target.mode}-${'event' in target ? target.event.id : 'new'}`} target={target} timezone={timezone} dayEvents={dayEvents} employeeName={employeeNames?.get(target.mode === 'add' ? target.employeeId : target.event.employeeId)} onRetarget={onRetarget} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

type TimeFieldsProps = {
  draft: AttendanceEntryDraft
  timezone: string
  timeInFuture: boolean
  dateInFuture: boolean
  patch: (next: Partial<AttendanceEntryDraft>) => void
}

function TimeFields({ draft, timezone, timeInFuture, dateInFuture, patch }: TimeFieldsProps) {
  const { t } = useTranslation('hr')
  return (
    <div className='grid gap-3 sm:grid-cols-3'>
      <div className='space-y-1 sm:col-span-3'>
        <label htmlFor='entry-type' className='text-sm font-medium'>{t('clock.entry.type')}</label>
        <select
          id='entry-type'
          value={draft.type}
          onChange={(event) => patch({ type: event.target.value })}
          className='flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm'
        >
          {EVENT_TYPES.map((type) => (
            <option key={type} value={type}>{formatAttendanceEventType(type)}</option>
          ))}
        </select>
      </div>
      <div className='space-y-1 sm:col-span-2'>
        <label htmlFor='entry-date' className='text-sm font-medium'>{t('clock.entry.date')}</label>
        <DateField id='entry-date' className='min-h-11' value={draft.date} maxDate={todayInZone(timezone)} aria-invalid={dateInFuture || undefined} aria-describedby={dateInFuture ? 'entry-date-error' : undefined} onChange={(date) => patch({ date })} />
        {dateInFuture ? <p id='entry-date-error' role='alert' className='text-sm text-destructive'>{t('clock.entry.dateInFuture')}</p> : null}
      </div>
      <div className='space-y-1'>
        <label htmlFor='entry-time' className='text-sm font-medium'>{t('clock.entry.time')}</label>
        <Input id='entry-time' type='time' className='min-h-11' value={draft.time} aria-invalid={timeInFuture || undefined} aria-describedby={timeInFuture ? 'entry-time-error' : undefined} onChange={(event) => patch({ time: event.target.value })} />
        {timeInFuture ? <p id='entry-time-error' role='alert' className='text-sm text-destructive'>{t('clock.entry.timeInFuture')}</p> : null}
      </div>
    </div>
  )
}

type EntryMutations = {
  punch: ReturnType<typeof usePunchEmployeeClock>
  correct: ReturnType<typeof useCorrectAttendanceEvent>
  cancel: ReturnType<typeof useCancelAttendanceEvent>
}
type EntryValues = { type: AttendanceEventType; occurredAt: string | undefined; reason: string; withPartner: boolean; partnerEventId?: string }
type EntryOptions = { onSuccess: () => void; onError: (failure: unknown) => void }

function dispatchEntry(m: EntryMutations, target: EntryFormTarget, v: EntryValues, options: EntryOptions) {
  if (target.mode === 'add') {
    m.punch.mutate({ employeeId: target.employeeId, type: v.type, occurredAt: v.occurredAt, note: v.reason }, options)
  } else if (target.mode === 'correct') {
    m.correct.mutate({ eventId: target.event.id, payload: { type: v.type, occurredAt: v.occurredAt, reason: v.reason } }, options)
  } else {
    m.cancel.mutate({ eventId: target.event.id, payload: { reason: v.reason, withPartner: v.withPartner || undefined, partnerEventId: v.withPartner ? v.partnerEventId : undefined } }, options)
  }
}

function EntryFooter({ mode, disabled, onClose }: { mode: EntryFormTarget['mode']; disabled: boolean; onClose: () => void }) {
  const { t } = useTranslation('hr')
  return (
    <DialogFooter className='gap-2 max-sm:flex-col-reverse'>
      <Button type='button' variant='outline' className='min-h-11' onClick={onClose}>{t('clock.entry.close')}</Button>
      <Button type='submit' className='min-h-11' variant={mode === 'cancel' ? 'destructive' : 'default'} disabled={disabled}>
        {t(`clock.entry.${mode}.submit`)}
      </Button>
    </DialogFooter>
  )
}

/** The entry a success toast reports: the cancelled original, or the new values. */
function successEntry(target: EntryFormTarget, type: string, occurredAt: string | undefined) {
  return target.mode === 'cancel' ? { type: target.event.type, occurredAt: target.event.occurredAt } : { type, occurredAt }
}

/** The original entry above a correction or cancellation (AUT-2398). */
function OriginalEntry({ target, timezone }: { target: EntryFormTarget; timezone: string }) {
  const { t, i18n } = useTranslation('hr')
  if (target.mode === 'add') return null
  return <p className='text-sm text-muted-foreground' data-testid='attendance-entry-original'>{originalEntryLine(t, target.event, timezone, i18n.language)}</p>
}

function EntryForm({ target, timezone, dayEvents, employeeName, onRetarget, onClose }: { target: EntryFormTarget; timezone: string; dayEvents: readonly AttendanceEvent[]; employeeName?: string; onRetarget?: (target: AttendanceEntryTarget) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation('hr')
  const [draft, setDraft] = useState(() => initialDraft(target, timezone))
  const notices = useEntryNotices(target, dayEvents)
  const punch = usePunchEmployeeClock()
  const correct = useCorrectAttendanceEvent()
  const cancel = useCancelAttendanceEvent()
  const pending = punch.isPending || correct.isPending || cancel.isPending
  const withTime = target.mode !== 'cancel'
  const dateInFuture = withTime && draft.date > todayInZone(timezone)
  const timeInFuture = withTime && !dateInFuture && isOccurredAtInFuture(timezone, draft.date, draft.time)
  const patch = (next: Partial<AttendanceEntryDraft>) => setDraft((current) => ({ ...current, ...next }))

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (reportInvalidDateField(event.currentTarget)) return
    const occurredAt = withTime ? (toOccurredAt(timezone, draft.date, draft.time) ?? undefined) : undefined
    if (!isDraftComplete(draft, withTime) || (withTime && !occurredAt) || timeInFuture || dateInFuture) return
    const options = {
      onSuccess: () => {
        toast.success(entrySuccessMessage(t, target.mode, employeeName, successEntry(target, draft.type, occurredAt), timezone, i18n.language))
        onClose()
      },
      onError: notices.fail,
    }
    const reason = draft.reason.trim()
    notices.clear()
    dispatchEntry({ punch, correct, cancel }, target, { type: draft.type as AttendanceEventType, occurredAt, reason, withPartner: notices.withPartner, partnerEventId: target.mode === 'cancel' ? target.partner?.id : undefined }, options)
  }

  return (
    <form onSubmit={handleSubmit} className='space-y-4' noValidate>
      <DialogHeader>
        <DialogTitle>{entryDialogTitle(t, target.mode, employeeName)}</DialogTitle>
        <OriginalEntry target={target} timezone={timezone} />
      </DialogHeader>

      {withTime ? <TimeFields draft={draft} timezone={timezone} timeInFuture={timeInFuture} dateInFuture={dateInFuture} patch={patch} /> : null}

      <div className='space-y-1'>
        <label htmlFor='entry-reason' className='text-sm font-medium'>
          {t(target.mode === 'add' ? 'clock.entry.note' : 'clock.entry.reason')}
        </label>
        <Input id='entry-reason' className='min-h-11' value={draft.reason} onChange={(event) => patch({ reason: event.target.value })} />
      </div>

      <EntryNotices {...notices.noticeProps} timezone={timezone} onRetarget={onRetarget} />

      <EntryFooter mode={target.mode} disabled={pending || timeInFuture || dateInFuture || !isDraftComplete(draft, withTime)} onClose={onClose} />
    </form>
  )
}
