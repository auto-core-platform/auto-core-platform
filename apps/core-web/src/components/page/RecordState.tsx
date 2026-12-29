import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'

interface Props<T> {
  query: { data: T | undefined; isPending: boolean; isFetching?: boolean; error: unknown; refetch: () => unknown }
  back: { to: string; label: string }
  /** Translated, e.g. "Rechnung nicht gefunden". */
  notFound: string
  /** Translated text for a failure the API gives no reason for. */
  failed?: string
  children: (record: T) => ReactNode
}

/** Loading, not found and failed look and behave the same on every record page: a way back, and a second try after a failure. */
export function RecordState<T>({ query, back, notFound, failed, children }: Props<T>) {
  const { t } = useTranslation('common')
  if (query.data) return <>{children(query.data)}</>
  if (query.isPending) return <DetailSkeleton />
  const missing = !query.error || getErrorStatus(query.error) === 404
  return (
    <Empty>
      <EmptyDescription>{missing ? notFound : getErrorMessage(query.error, failed)}</EmptyDescription>
      <div className="flex flex-wrap justify-center gap-2">
        {missing ? null : <Button type="button" className="min-h-11" data-action-exempt="ui-state" disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => void query.refetch()}>{t('recordPage.retry')}</Button>}
        <Button variant="outline" className="min-h-11" asChild><Link to={back.to}>{back.label}</Link></Button>
      </div>
    </Empty>
  )
}
