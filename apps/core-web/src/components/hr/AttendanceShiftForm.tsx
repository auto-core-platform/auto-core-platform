import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateAttendanceShift } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'
import { isOccurredAtInFuture, todayInZone, toOccurredAt } from './attendance-entry-form'

type Draft = { date: string; from: string; to: string; breakFrom: string; breakTo: string; reason: string }

/** The optional break (AUT-3006): both times or none, inside the shift. */
function breakBlocker({ from, to, breakFrom, breakTo }: Draft): 'breakPair' | 'breakRange' | null {
  if (!breakFrom && !breakTo) return null
  if (!breakFrom || !breakTo) return 'breakPair'
  return breakFrom > from && breakTo > breakFrom && breakTo < to ? null : 'breakRange'
}

/** Why the submit button is disabled, as a message key; null when the draft can be sent. */
export function shiftBlocker(draft: Draft, timezone: string): 'fillAll' | 'order' | 'breakPair' | 'breakRange' | 'future' | null {
  if (!draft.date || !draft.from || !draft.to || !draft.reason.trim()) return 'fillAll'
  if (draft.to <= draft.from) return 'order'
  return breakBlocker(draft) ?? (isOccurredAtInFuture(timezone, draft.date, draft.to) ? 'future' : null)
}

function shiftBreaks(draft: Draft, timezone: string): { startAt: string; endAt: string }[] | undefined {
  const startAt = toOccurredAt(timezone, draft.date, draft.breakFrom)
  const endAt = toOccurredAt(timezone, draft.date, draft.breakTo)
  return startAt && endAt ? [{ startAt, endAt }] : undefined
}

/** Adds a whole shift (Kommen and Gehen) in one step, also into a gap before later shifts (AUT-2399). */
export function AttendanceShiftForm({ employeeId, day, timezone, onClose }: { employeeId: string; day: string; timezone: string; onClose: () => void }) {
  const { t } = useTranslation('hr')
  const shift = useCreateAttendanceShift()
  const [draft, setDraft] = useState<Draft>({ date: day, from: '', to: '', breakFrom: '', breakTo: '', reason: '' })
  const [error, setError] = useState<string | null>(null)
  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }))
  const blocker = shiftBlocker(draft, timezone)

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const clockInAt = toOccurredAt(timezone, draft.date, draft.from)
    const clockOutAt = toOccurredAt(timezone, draft.date, draft.to)
    if (blocker || !clockInAt || !clockOutAt) return
    setError(null)
    shift.mutate(
      { employeeId, clockInAt, clockOutAt, note: draft.reason.trim(), breaks: shiftBreaks(draft, timezone) },
      {
        onSuccess: () => {
          toast.success(t('clock.entry.shift.success'))
          onClose()
        },
        onError: (failure) => setError(getErrorMessage(failure, t('clock.entry.failed'))),
      },
    )
  }

  return (
    <form onSubmit={guardDateTextSubmit(handleSubmit)} className='space-y-4' noValidate data-testid='attendance-shift-form'>
      <DialogHeader>
        <DialogTitle>{t('clock.entry.shift.title')}</DialogTitle>
      </DialogHeader>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='space-y-1 sm:col-span-2'>
          <label htmlFor='shift-date' className='text-sm font-medium'>{t('clock.entry.date')}</label>
          <DateField id='shift-date' className='min-h-11' value={draft.date} maxDate={todayInZone(timezone)} onChange={(date) => patch({ date })} />
        </div>
        <div className='space-y-1'>
          <label htmlFor='shift-from' className='text-sm font-medium'>{t('clock.entry.shift.from')}</label>
          <Input id='shift-from' type='time' className='min-h-11' value={draft.from} onChange={(event) => patch({ from: event.target.value })} />
        </div>
        <div className='space-y-1'>
          <label htmlFor='shift-to' className='text-sm font-medium'>{t('clock.entry.shift.to')}</label>
          <Input id='shift-to' type='time' className='min-h-11' value={draft.to} onChange={(event) => patch({ to: event.target.value })} />
        </div>
        <div className='space-y-1'>
          <label htmlFor='shift-break-from' className='text-sm font-medium'>{t('clock.entry.shift.breakFrom')}</label>
          <Input id='shift-break-from' type='time' className='min-h-11' value={draft.breakFrom} onChange={(event) => patch({ breakFrom: event.target.value })} />
        </div>
        <div className='space-y-1'>
          <label htmlFor='shift-break-to' className='text-sm font-medium'>{t('clock.entry.shift.breakTo')}</label>
          <Input id='shift-break-to' type='time' className='min-h-11' value={draft.breakTo} onChange={(event) => patch({ breakTo: event.target.value })} />
        </div>
      </div>
      <div className='space-y-1'>
        <label htmlFor='shift-reason' className='text-sm font-medium'>{t('clock.entry.note')}</label>
        <Input id='shift-reason' className='min-h-11' value={draft.reason} onChange={(event) => patch({ reason: event.target.value })} />
      </div>
      {error ? (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {blocker ? <p className='text-sm text-muted-foreground' data-testid='attendance-shift-blocker'>{t(`clock.entry.shift.blocker.${blocker}`)}</p> : null}
      <DialogFooter className='gap-2 max-sm:flex-col-reverse'>
        <Button type='button' variant='outline' className='min-h-11' onClick={onClose}>{t('clock.entry.close')}</Button>
        <Button type='submit' className='min-h-11' disabled={shift.isPending || blocker !== null}>{t('clock.entry.shift.submit')}</Button>
      </DialogFooter>
    </form>
  )
}
