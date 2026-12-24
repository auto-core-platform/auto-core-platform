import { useEffect } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { AttendanceEvent } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatDate, formatTimeInZone } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatAttendanceEventType } from '@/lib/i18n/enum-labels'

import { describeAttendanceChange } from './attendance-change'

type ChangeProps = { event: AttendanceEvent; timezone: string; t: TFunction<'hr'> }

/** "Geändert von <Name>, <Zeitpunkt>, vorher <alt>" under a punch (AUT-3008); nothing for untouched punches. */
export function AttendanceChangeNote({ event, timezone, t, withReason = false }: ChangeProps & { withReason?: boolean }) {
  const text = describeAttendanceChange(event, timezone, t)
  if (!text) return null
  const reason = withReason ? event.change?.reason : null

  return (
    <span className='flex flex-col text-sm break-words text-muted-foreground' data-testid='attendance-change'>
      <span>{text}</span>
      {reason ? <span>{t('clock.change.reason', { reason })}</span> : null}
    </span>
  )
}

/** The employee's own changed punches, without the ones today's timeline already shows. */
export function OwnAttendanceChanges({ changes = [], todayEvents = [], timezone }: {
  changes?: readonly AttendanceEvent[]
  todayEvents?: readonly AttendanceEvent[]
  timezone?: string
}) {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])
  const shownToday = new Set(todayEvents.map((event) => event.id))
  const rows = changes.filter((event) => !shownToday.has(event.id))
  if (rows.length === 0 || !timezone) return null

  return (
    <section className='space-y-3 rounded-lg border bg-card p-4' aria-labelledby='own-changes-heading'>
      <h2 id='own-changes-heading' className='text-lg font-semibold'>{t('clock.change.ownTitle')}</h2>
      <ul className='space-y-3'>
        {rows.map((event) => (
          <li key={event.id} className='flex flex-col gap-1 rounded-md border px-4 py-3'>
            <span className='flex flex-wrap items-center gap-x-3 gap-y-1'>
              <time className={event.voided ? 'font-mono text-sm line-through' : 'font-mono text-sm'} dateTime={event.occurredAt}>
                {formatDate(event.occurredAt, { timeZone: timezone })} {formatTimeInZone(event.occurredAt, timezone)}
              </time>
              <StatusBadge status={event.type} label={formatAttendanceEventType(event.type)} />
            </span>
            <AttendanceChangeNote event={event} timezone={timezone} t={t} withReason />
          </li>
        ))}
      </ul>
    </section>
  )
}
