import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { HistoryPages } from '@/hooks/useHistoryPages'

type HistoryKind = 'invoices' | 'orders'

/** "20 von 35" above a history table. */
export function HistoryCount<T>({ kind, history }: { kind: HistoryKind; history: HistoryPages<T> }) {
  const { t } = useTranslation('vehicles')
  if (history.totalCount === 0) return null
  const values = { shown: history.rows.length, total: history.totalCount }
  return (
    <p data-testid={`vehicle-${kind}-count`} className='px-4 py-2 text-sm text-muted-foreground'>
      {kind === 'invoices' ? t('detail.history.invoicesCount', values) : t('detail.history.ordersCount', values)}
    </p>
  )
}

/** "Load more" below a history table; a failed load keeps the button so it can be repeated. */
export function HistoryLoadMore<T>({ kind, history }: { kind: HistoryKind; history: HistoryPages<T> }) {
  const { t } = useTranslation('vehicles')
  const { hasMore, isLoadingMore, loadFailed, loadMore } = history
  if (!hasMore && !loadFailed) return null
  return (
    <div className='flex flex-col items-center gap-2 p-3'>
      {hasMore && (
        <Button
          type='button'
          variant='outline'
          className='max-sm:min-h-11'
          data-action-exempt='ui-state'
          disabled={isLoadingMore}
          onClick={loadMore}
        >
          {t('detail.history.loadMore')}
        </Button>
      )}
      {loadFailed && (
        <p role='alert' className='text-sm text-destructive'>
          {kind === 'invoices' ? t('detail.history.invoicesLoadFailed') : t('detail.history.ordersLoadFailed')}
        </p>
      )}
    </div>
  )
}
