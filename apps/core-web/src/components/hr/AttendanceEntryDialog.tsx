import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type AttendanceEvent,
  type PunchResponse,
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
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'
import { entryDialogTitle, entrySuccessMessage, originalEntryLine } from './attendance-entry-summary'
import { withPausedTasksMessage } from './usePunchConfirmation'
import { AttendanceShiftForm } from './AttendanceShiftForm'
import { EntryNotices, useEntryNotices } from './AttendanceEntryExtras'
import { type EntryBlockReason, entryBlockReason, expectedNextType, isDraftComplete, isOccurredAtInFuture, todayInZone, toLocalParts, toOccurredAt, type AttendanceEntryDraft } from './attendance-entry-form'

type AttendanceEventType = components['schemas']['AttendanceEventType']

/** The 23:59 job ended this leave, so it also ended the open task time (AUT-3001). */
function AutoCloseLaborNote({ target, time }: { target: EntryFormTarget; time: string }) {
  const { t } = useTranslation('hr')
  if (target.mode !== 'correct' || target.event.source !== 'AUTO_SHIFT_CLOSE' || target.event.type !== 'CLOCK_OUT') return null
  return <p className='text-sm text-muted-foreground' data-testid='attendance-entry-auto-close-labor'>{t('clock.entry.correct.autoCloseLabor', { time: time || '—' })}</p>
}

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

function initialDraft(target: EntryFormTarget, timezone: string, dayEvents: readonly AttendanceEvent[]): AttendanceEntryDraft {
  if (target.mode === 'add') return { type: expectedNextType(dayEvents, target.employeeId), date: target.day, time: '', reason: '' }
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
        <label htmlFor='entry-time' className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('clock.entry.time')}</label>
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
type EntryOptions = { onSuccess: (response: PunchResponse) => void; onError: (failure: unknown) => void }

function dispatchEntry(m: EntryMutations, target: EntryFormTarget, v: EntryValues, options: EntryOptions) {
  if (target.mode === 'add') {
    m.punch.mutate({ employeeId: target.employeeId, type: v.type, occurredAt: v.occurredAt, note: v.reason }, options)
  } else if (target.mode === 'correct') {
    m.correct.mutate({ eventId: target.event.id, payload: { type: v.type, occurredAt: v.occurredAt, reason: v.reason } }, options)
  } else {
    m.cancel.mutate({ eventId: target.event.id, payload: { reason: v.reason, withPartner: v.withPartner || undefined, partnerEventId: v.withPartner ? v.partnerEventId : undefined } }, options)
  }
}

const BLOCK_REASON_ID = 'entry-block-reason'

function EntryFooter({ mode, pending, block, onClose }: { mode: EntryFormTarget['mode']; pending: boolean; block: EntryBlockReason | null; onClose: () => void }) {
  const { t } = useTranslation('hr')
  const reason = block ? t(block === 'reason' ? `clock.entry.${mode}.reasonMissing` : `clock.entry.blocked.${block}`) : null
  return (
    <DialogFooter className='gap-2 max-sm:flex-col-reverse'>
      <Button type='button' variant='outline' className='min-h-11' onClick={onClose}>{t('clock.entry.close')}</Button>
      <div className='flex flex-col gap-1 sm:items-end'>
        <Button type='submit' className='min-h-11' variant={mode === 'cancel' ? 'destructive' : 'default'} disabled={pending || block !== null} aria-describedby={disabledReasonDescribedBy(BLOCK_REASON_ID, reason)}>
          {t(`clock.entry.${mode}.submit`)}
        </Button>
        <DisabledReason id={BLOCK_REASON_ID} reason={reason} />
      </div>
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
  const [draft, setDraft] = useState(() => initialDraft(target, timezone, dayEvents))
  const notices = useEntryNotices(target, dayEvents)
  const punch = usePunchEmployeeClock()
  const correct = useCorrectAttendanceEvent()
  const cancel = useCancelAttendanceEvent()
  const pending = punch.isPending || correct.isPending || cancel.isPending
  const withTime = target.mode !== 'cancel'
  const dateInFuture = withTime && draft.date > todayInZone(timezone)
  const timeInFuture = withTime && !dateInFuture && isOccurredAtInFuture(timezone, draft.date, draft.time)
  const patch = (next: Partial<AttendanceEntryDraft>) => setDraft((current) => ({ ...current, ...next }))

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const occurredAt = withTime ? (toOccurredAt(timezone, draft.date, draft.time) ?? undefined) : undefined
    if (!isDraftComplete(draft, withTime) || (withTime && !occurredAt) || timeInFuture || dateInFuture) return
    const options = {
      onSuccess: (response: PunchResponse) => {
        // AUT-3000: a cancel or correction may end running order time; the message names the paused task like a punch
        toast.success(withPausedTasksMessage(t, entrySuccessMessage(t, target.mode, employeeName, successEntry(target, draft.type, occurredAt), timezone, i18n.language), response.pausedTasks))
        onClose()
      },
      onError: notices.fail,
    }
    const reason = draft.reason.trim()
    notices.clear()
    dispatchEntry({ punch, correct, cancel }, target, { type: draft.type as AttendanceEventType, occurredAt, reason, withPartner: notices.withPartner, partnerEventId: target.mode === 'cancel' ? target.partner?.id : undefined }, options)
  }

  return (
    <form onSubmit={guardDateSubmit(handleSubmit)} className='space-y-4' noValidate>
      <DialogHeader>
        <DialogTitle>{entryDialogTitle(t, target.mode, employeeName)}</DialogTitle>
        <OriginalEntry target={target} timezone={timezone} />
      </DialogHeader>

      {withTime ? <TimeFields draft={draft} timezone={timezone} timeInFuture={timeInFuture} dateInFuture={dateInFuture} patch={patch} /> : null}

      <div className='space-y-1'>
        <label htmlFor='entry-reason' className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>
          {t(target.mode === 'add' ? 'clock.entry.note' : 'clock.entry.reason')}
        </label>
        <Input id='entry-reason' className='min-h-11' aria-required='true' value={draft.reason} onChange={(event) => patch({ reason: event.target.value })} />
      </div>

      <AutoCloseLaborNote target={target} time={draft.time} />

      <EntryNotices {...notices.noticeProps} timezone={timezone} onRetarget={onRetarget} />

      <EntryFooter mode={target.mode} pending={pending} block={entryBlockReason(draft, withTime, timeInFuture || dateInFuture)} onClose={onClose} />
    </form>
  )
}
