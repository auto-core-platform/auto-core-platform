import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateAttendanceRequest, useMyAttendanceEntries } from '@/api/hr-attendance-requests'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatTimeInZone } from '@/lib/format'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { todayInZone } from './attendance-entry-form'
import { needsEndTime, requestBlockReason, toRequestPayload, type AttendanceRequestDraft } from './attendance-request'

const EVENT_TYPES = ['CLOCK_IN', 'PAUSE', 'DOCTOR', 'CLOCK_OUT'] as const
const BLOCK_REASON_ID = 'attendance-request-block-reason'

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className='space-y-1'>
      <label htmlFor={id} className={required ? `text-sm font-medium ${REQUIRED_LABEL_CLASS}` : 'text-sm font-medium'}>{label}</label>
      {children}
    </div>
  )
}

type DraftProps = {
  draft: AttendanceRequestDraft
  timezone: string
  patch: (next: Partial<AttendanceRequestDraft>) => void
}

/** Which entry is wrong (or that one is missing, and which). */
function EntryFields({ draft, timezone, patch }: DraftProps) {
  const { t } = useTranslation('hr')
  const { data: entries = [] } = useMyAttendanceEntries(draft.day)
  return (
    <>
      <Field id='request-day' label={t('clock.entry.date')}>
        <DateField id='request-day' className='min-h-11' value={draft.day} maxDate={todayInZone(timezone)} onChange={(day) => patch({ day, eventId: '' })} />
      </Field>
      <Field id='request-entry' label={t('clock.request.entry')}>
        <select id='request-entry' className={cn(mobileNativeSelectClass, 'min-h-11')} value={draft.eventId} onChange={(event) => patch({ eventId: event.target.value })}>
          <option value=''>{t('clock.request.missing')}</option>
          {entries.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {`${formatTimeInZone(entry.occurredAt, timezone) ?? '—'} ${formatAttendanceEventType(entry.type)}`}
            </option>
          ))}
        </select>
      </Field>
      {draft.eventId === '' ? (
        <Field id='request-type' label={t('clock.entry.type')}>
          <select id='request-type' className={cn(mobileNativeSelectClass, 'min-h-11')} value={draft.type} onChange={(event) => patch({ type: event.target.value })}>
            {EVENT_TYPES.map((type) => <option key={type} value={type}>{formatAttendanceEventType(type)}</option>)}
          </select>
        </Field>
      ) : null}
    </>
  )
}

function TimeFields({ draft, withEnd, patch }: Omit<DraftProps, 'timezone'> & { withEnd: boolean }) {
  const { t } = useTranslation('hr')
  return (
    <div className='grid grid-cols-2 gap-3'>
      <Field id='request-time' label={t(withEnd ? 'clock.request.from' : 'clock.request.time')} required>
        <Input id='request-time' type='time' className='min-h-11' aria-required='true' value={draft.time} onChange={(event) => patch({ time: event.target.value })} />
      </Field>
      {withEnd ? (
        <Field id='request-end-time' label={t('clock.request.until')} required>
          <Input id='request-end-time' type='time' className='min-h-11' aria-required='true' value={draft.endTime} onChange={(event) => patch({ endTime: event.target.value })} />
        </Field>
      ) : null}
    </div>
  )
}

function RequestForm({ timezone, onClose }: { timezone: string; onClose: () => void }) {
  const { t } = useTranslation('hr')
  const create = useCreateAttendanceRequest()
  const [draft, setDraft] = useState<AttendanceRequestDraft>(() => ({ day: todayInZone(timezone), eventId: '', type: 'PAUSE', time: '', endTime: '', reason: '' }))
  const patch = (next: Partial<AttendanceRequestDraft>) => setDraft((current) => ({ ...current, ...next }))
  const { data: entries = [] } = useMyAttendanceEntries(draft.day)
  const block = requestBlockReason(draft, timezone, entries)
  const reason = block ? t(`clock.request.blocked.${block}`) : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (block) return
    create.mutate(toRequestPayload(draft, timezone, entries), {
      onSuccess: () => {
        toast.success(t('clock.request.sent'))
        onClose()
      },
      onError: (error) => toast.error(getErrorMessage(error, t('clock.request.failed'))),
    })
  }

  return (
    <form onSubmit={guardDateSubmit(submit)} className='space-y-4' noValidate>
      <DialogHeader>
        <DialogTitle>{t('clock.request.open')}</DialogTitle>
      </DialogHeader>
      <EntryFields draft={draft} timezone={timezone} patch={patch} />
      <TimeFields draft={draft} withEnd={needsEndTime(draft, timezone, entries)} patch={patch} />
      <Field id='request-reason' label={t('clock.entry.reason')} required>
        <Input id='request-reason' className='min-h-11' aria-required='true' maxLength={500} value={draft.reason} onChange={(event) => patch({ reason: event.target.value })} />
      </Field>
      <DialogFooter className='gap-2 max-sm:flex-col-reverse'>
        <Button type='button' variant='outline' className='min-h-11' onClick={onClose}>{t('clock.entry.close')}</Button>
        <div className='flex flex-col gap-1 sm:items-end'>
          <Button type='submit' className='min-h-11' disabled={create.isPending || block !== null} aria-describedby={disabledReasonDescribedBy(BLOCK_REASON_ID, reason)}>
            {t('clock.request.submit')}
          </Button>
          <DisabledReason id={BLOCK_REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

export function AttendanceRequestDialog({ open, timezone, onClose }: { open: boolean; timezone: string; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-md' data-testid='attendance-request-dialog' aria-describedby={undefined}>
        {open ? <RequestForm timezone={timezone} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}
