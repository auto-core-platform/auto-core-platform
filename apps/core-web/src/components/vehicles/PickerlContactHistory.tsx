import { useTranslation } from 'react-i18next'
import { formatDate, formatDateTime } from '@/lib/format'
import type { components } from '@/api/generated/openapi'

type PickerlContactEntry = components['schemas']['PickerlContactHistoryEntryDto']

function HistoryEntry({ entry }: { entry: PickerlContactEntry }) {
  const { t } = useTranslation('vehicles')
  return (
    <li className="rounded-md border p-2 text-sm">
      <p className="font-medium">
        {t(`pickerlDue.contactDialog.channels.${entry.channel}`)}
        {entry.outcome ? ` · ${t(`pickerlDue.contactDialog.outcomes.${entry.outcome}`)}` : ''}
      </p>
      <p className="text-muted-foreground">
        {formatDateTime(entry.contacted_at)}
        {entry.actor_name ? ` · ${entry.actor_name}` : ''}
      </p>
      {entry.note ? <p className="break-words">{entry.note}</p> : null}
      {entry.follow_up_on ? (
        <p className="text-muted-foreground">{t('followUp.resubmission', { date: formatDate(entry.follow_up_on) })}</p>
      ) : null}
    </li>
  )
}

/** Earlier Pickerl contacts with the current keeper, newest first (AUT-3671). */
export function PickerlContactHistory({
  entries,
  isLoading,
  isError,
}: {
  entries: PickerlContactEntry[]
  isLoading: boolean
  isError: boolean
}) {
  const { t } = useTranslation('vehicles')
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
            <HistoryEntry key={entry.id} entry={entry} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}
