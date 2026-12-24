import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import type { useAgentProposals } from '@/api/agent-proposals'

type HistoryQuery = ReturnType<typeof useAgentProposals>

/** Count above and "load more" below the all-status history; the pending view renders only the rows. */
export function ApprovalsHistoryPaging({
  query,
  active,
  children,
}: {
  query: HistoryQuery
  active: boolean
  children: ReactNode
}) {
  const shown = active && !query.isError
  return (
    <>
      {shown && <ApprovalsHistoryCount query={query} />}
      {children}
      {shown && <ApprovalsHistoryLoadMore query={query} />}
    </>
  )
}

/** "100 von 147" above the history; without a known total only the loaded number. */
function ApprovalsHistoryCount({ query }: { query: HistoryQuery }) {
  const { t } = useTranslation('agent')
  const loaded = query.data?.data.length ?? 0
  const total = query.data?.total
  if (loaded === 0) return null
  return (
    <p className="text-sm text-muted-foreground" role="status" data-testid="history-count">
      {typeof total === 'number'
        ? t('approvals.history.count', { loaded: formatNumber(loaded), total: formatNumber(total) })
        : t('approvals.history.countLoaded', { loaded: formatNumber(loaded) })}
    </p>
  )
}

/** Loads older proposals; a failed page keeps the list and offers a retry. */
function ApprovalsHistoryLoadMore({ query }: { query: HistoryQuery }) {
  const { t } = useTranslation(['agent', 'common'])
  if (!query.hasNextPage) return null
  return (
    <div className="flex flex-col items-center gap-2">
      {query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-destructive" data-testid="history-load-more-error">
          {t('common:dataTable.infinite.loadMoreFailed')}
        </p>
      )}
      <Button
        data-action-exempt="ui-state"
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={query.isFetchingNextPage}
        aria-busy={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
        data-testid="history-load-more-btn"
      >
        {query.isFetchNextPageError
          ? t('agent:common.retry')
          : t('common:dataTable.infinite.loadMore')}
      </Button>
    </div>
  )
}
