import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { AttendanceEvent } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { getErrorBody, getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'
import { formatTimeInZone } from '@/lib/format/display'
import type { AttendanceEntryTarget } from './AttendanceEntryDialog'

type EntryFormTarget = Exclude<AttendanceEntryTarget, { mode: 'shift' }>

const ALREADY_CORRECTED = 'ATTENDANCE_EVENT_ALREADY_CORRECTED'

function entryLabel(event: AttendanceEvent, timezone: string): string {
  return `${formatAttendanceEventType(event.type)} ${formatTimeInZone(event.occurredAt, timezone) ?? ''}`.trim()
}

/** "Pause 12:00 + Kommen 12:30 zusammen stornieren": one reason, one step (AUT-2399). */
function CancelPartnerOption({
  event,
  partner,
  timezone,
  checked,
  onChange,
}: {
  event: AttendanceEvent
  partner: AttendanceEvent
  timezone: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('hr')
  return (
    <label htmlFor='entry-with-partner' className='flex min-h-11 cursor-pointer items-center gap-3 text-sm'>
      <Checkbox id='entry-with-partner' checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <span>{t('clock.entry.cancel.withPartner', { first: entryLabel(event, timezone), second: entryLabel(partner, timezone) })}</span>
    </label>
  )
}

/** The row that replaced a corrected entry, when the server says the entry was already corrected. */
function findReplacementEvent(failure: unknown, dayEvents: readonly AttendanceEvent[]): AttendanceEvent | null {
  if (getErrorCode(failure) !== ALREADY_CORRECTED) return null
  const id = getErrorBody(failure)?.replacementEventId
  return typeof id === 'string' ? (dayEvents.find((e) => e.id === id) ?? null) : null
}

function OpenReplacementButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation('hr')
  return (
    <Button type='button' variant='outline' className='mt-2 min-h-11' onClick={onOpen}>
      {t('clock.entry.openReplacement')}
    </Button>
  )
}

/** Error text, the pair-cancel option and the "already corrected" follow-up of the entry dialog. */
export function useEntryNotices(target: EntryFormTarget, dayEvents: readonly AttendanceEvent[]) {
  const { t } = useTranslation('hr')
  const [error, setError] = useState<string | null>(null)
  const [replacement, setReplacement] = useState<AttendanceEvent | null>(null)
  const [partnerChecked, setPartnerChecked] = useState(true)
  return {
    withPartner: target.mode === 'cancel' && Boolean(target.partner) && partnerChecked,
    clear: () => setError(null),
    fail: (cause: unknown) => {
      setError(getErrorMessage(cause, t('clock.entry.failed')))
      setReplacement(findReplacementEvent(cause, dayEvents))
    },
    noticeProps: { target, error, replacement, partnerChecked, onPartnerChange: setPartnerChecked },
  }
}

type EntryNoticesProps = ReturnType<typeof useEntryNotices>['noticeProps'] & {
  timezone: string
  onRetarget?: (target: AttendanceEntryTarget) => void
}

export function EntryNotices({ target, error, replacement, partnerChecked, onPartnerChange, timezone, onRetarget }: EntryNoticesProps) {
  return (
    <>
      {target.mode === 'cancel' && target.partner ? (
        <CancelPartnerOption event={target.event} partner={target.partner} timezone={timezone} checked={partnerChecked} onChange={onPartnerChange} />
      ) : null}
      {error ? (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>
            {error}
            {replacement && onRetarget ? (
              <OpenReplacementButton onOpen={() => onRetarget({ mode: target.mode === 'cancel' ? 'cancel' : 'correct', event: replacement })} />
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}
