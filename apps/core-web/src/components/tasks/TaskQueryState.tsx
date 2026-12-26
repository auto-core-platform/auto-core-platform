import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/** Loading and error state of a task list. */
export function TaskQueryState({ isError, onRetry }: { isError: boolean; onRetry: () => void }) {
  const { t } = useTranslation('tasks')
  if (!isError) return <Skeleton className="h-16 w-full" />
  return (
    <div className="flex flex-wrap items-center gap-2" role="alert">
      <p className="text-sm text-destructive">{t('loadFailed')}</p>
      <Button variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  )
}
