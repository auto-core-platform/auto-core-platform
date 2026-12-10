import { useTranslation } from 'react-i18next'
import type { FollowUpEntry } from '@/api/follow-up'
import { useFollowUpLabels } from './follow-up-labels'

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
    <section aria-label={t('followUp.history.title')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('followUp.history.title')}</h3>
      {isLoading ? <p className="text-sm text-muted-foreground">{t('followUp.history.loading')}</p> : null}
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('followUp.history.error')}
        </p>
      ) : null}
      {!isLoading && !isError && entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('followUp.history.empty')}</p>
      ) : null}
      {entries.length > 0 ? (
        <ul className="space-y-2">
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
        </ul>
      ) : null}
    </section>
  )
}
