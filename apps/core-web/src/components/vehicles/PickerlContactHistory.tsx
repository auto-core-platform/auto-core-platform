import { useTranslation } from 'react-i18next'
import { HistorySection } from '@/components/follow-up/HistorySection'
import { useFollowUpLabels } from '@/components/follow-up/follow-up-labels'
import type { components } from '@/api/generated/openapi'
import type { usePickerlContacts } from '@/api/vehicles'
import { formatDate, formatDateTime } from '@/lib/format'

type PickerlContactEntry = components['schemas']['PickerlContactHistoryEntryDto']

function HistoryEntry({ entry }: { entry: PickerlContactEntry }) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  return (
    <li className="rounded-md border p-2 text-sm">
      <p className="font-medium">
        {t(`pickerlDue.contactDialog.channels.${entry.channel}`)}
        {entry.outcome ? ` · ${labels.outcome(entry.outcome)}` : ''}
      </p>
      <p className="text-muted-foreground">
        {formatDateTime(entry.contacted_at)}
        {entry.actor_name ? ` · ${entry.actor_name}` : ''}
      </p>
      {entry.note ? <p className="break-words">{entry.note}</p> : null}
      {entry.follow_up_on ? (
        <p className="text-muted-foreground">{t('pickerlDue.followUpLabel', { date: formatDate(entry.follow_up_on) })}</p>
      ) : null}
    </li>
  )
}

/** Earlier Pickerl contacts with the current keeper, newest first (AUT-3671). */
export function PickerlContactHistory({
  history,
}: {
  history: Pick<ReturnType<typeof usePickerlContacts>, 'data' | 'isLoading' | 'isError'>
}) {
  const entries = history.data?.data ?? []
  return (
    <HistorySection isLoading={history.isLoading} isError={history.isError} count={entries.length}>
      {entries.map((entry) => (
        <HistoryEntry key={entry.id} entry={entry} />
      ))}
    </HistorySection>
  )
}
