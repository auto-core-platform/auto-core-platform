import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

/** The view switch of the inbox (pending only or all statuses) and the refresh button. */
export function InboxToolbar({
  pendingOnly,
  onPendingOnlyChange,
  onRefresh,
}: {
  pendingOnly: boolean
  onPendingOnlyChange: (value: boolean) => void
  onRefresh: () => void
}) {
  const { t } = useTranslation('agent')
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-2">
        <Button
          data-action-exempt="ui-state"
          type="button"
          variant={pendingOnly ? 'default' : 'outline'}
          size="sm"
          onClick={() => onPendingOnlyChange(true)}
          data-testid="filter-pending-btn"
        >
          {t('approvals.pendingOnly')}
        </Button>
        <Button
          data-action-exempt="ui-state"
          type="button"
          variant={!pendingOnly ? 'default' : 'outline'}
          size="sm"
          onClick={() => onPendingOnlyChange(false)}
          data-testid="filter-all-btn"
        >
          {t('approvals.showAll')}
        </Button>
      </div>

      <Button
        data-action-exempt="ui-state"
        type="button"
        variant="ghost"
        size="sm"
        onClick={onRefresh}
        className="text-muted-foreground hover:text-foreground"
        aria-label={t('common.refresh')}
      >
        <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {t('common.refresh')}
      </Button>
    </div>
  )
}
