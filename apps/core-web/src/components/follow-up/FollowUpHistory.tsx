import { useTranslation } from 'react-i18next'
import type { FollowUpEntry } from '@/api/follow-up'
import { useFollowUpLabels } from './follow-up-labels'
import { HistorySection } from './HistorySection'

type FollowUpHistoryProps = {
  entries: FollowUpEntry[]
  isLoading: boolean
  isError: boolean
  formatTimestamp: (value: string) => string
  formatDay: (day: string) => string
}

/** Earlier entries of a case, newest first: result, who and when, note and resubmission day. */
export function FollowUpHistory({ entries, isLoading, isError, formatTimestamp, formatDay }: FollowUpHistoryProps) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  return (
    <HistorySection isLoading={isLoading} isError={isError} count={entries.length}>
      {entries.map((entry) => (
        <li key={entry.id} className="rounded-md border p-2 text-sm">
          <p className="font-medium">{labels.outcome(entry.outcome)}</p>
          <p className="text-muted-foreground">
            {formatTimestamp(entry.created_at)}
            {entry.actor_name ? ` · ${entry.actor_name}` : ''}
          </p>
          {entry.note ? <p className="break-words">{entry.note}</p> : null}
          {entry.follow_up_on ? (
            <p className="text-muted-foreground">
              {t('followUp.resubmission', { date: formatDay(entry.follow_up_on) })}
            </p>
          ) : null}
        </li>
      ))}
    </HistorySection>
  )
}
