import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function InventoryLedgerLoadMore({
  visible,
  isFetching,
  failed,
  onLoadMore,
}: {
  visible: boolean
  isFetching: boolean
  failed: boolean
  onLoadMore?: () => void
}) {
  const { t } = useTranslation('inventory')
  if (!visible || !onLoadMore) return null
  return (
    <div className="flex flex-col items-center gap-2 border-t border-border px-4 py-3">
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t('ledger.loadMoreFailed')}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-full sm:w-auto"
        data-testid="inventory-ledger-load-more"
        disabled={isFetching}
        onClick={onLoadMore}
      >
        {isFetching ? t('ledger.loadingMore') : failed ? t('ledger.retryLoadMore') : t('ledger.loadMore')}
      </Button>
    </div>
  )
}
