import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/ui/empty'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'

interface Props<T> {
  query: { data: T | undefined; isPending: boolean; isFetching?: boolean; fetchStatus?: string; error: unknown; refetch: () => unknown }
  back: { to: string; label: string }
  /** Translated, e.g. "Rechnung nicht gefunden". */
  notFound: string
  /** Translated text for a failure the API gives no reason for. */
  failed?: string
  /** Translated, e.g. "Rechnung konnte nicht geladen werden". Stands above the reason, and alone when there is none. */
  failedTitle?: string
  children: (record: T) => ReactNode
}

/** Loading, not found and failed look and behave the same on every record page: a way back, and a second try after a failure. */
export function RecordState<T>({ query, back, notFound, failed, failedTitle, children }: Props<T>) {
  const { t } = useTranslation('common')
  if (query.data) return <>{children(query.data)}</>
  // Without a network the first load does not start: it goes on by itself once the network is back.
  const isOffline = query.isPending && query.fetchStatus === 'paused'
  if (query.isPending && !isOffline) return <DetailSkeleton />
  const missing = !isOffline && (!query.error || getErrorStatus(query.error) === 404)
  const reason = missing ? notFound : getErrorMessage(query.error, failed ?? failedTitle)
  return (
    <Empty>
      {missing || !failedTitle || failedTitle === reason ? null : <EmptyTitle>{failedTitle}</EmptyTitle>}
      <EmptyDescription>{reason}</EmptyDescription>
      <div className="flex flex-wrap justify-center gap-2">
        {missing ? null : <Button type="button" className="min-h-11" data-action-exempt="ui-state" disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => void query.refetch()}>{t('recordPage.retry')}</Button>}
        <Button variant="outline" className="min-h-11" asChild><Link to={back.to}>{back.label}</Link></Button>
      </div>
    </Empty>
  )
}
