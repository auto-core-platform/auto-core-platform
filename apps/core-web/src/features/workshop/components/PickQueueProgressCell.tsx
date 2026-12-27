import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useLocations } from '@/api/locations'
import { formatQuantityLocalized } from '@/lib/format/display'
import type { PickStagingProgress } from '../pick-progress'

interface PickQueueProgressCellProps {
  hasShortage: boolean
  progress: PickStagingProgress
  stagingLocationId: string | null
  /** AUT-4079: planned ahead, or a box that has to go back to stock. */
  stage?: 'PLANNED' | 'RETURN' | null
  /** Set for the box of a cancelled or stopped order: there is nothing left to pick, only to confirm. */
  returnButton?: ReactNode
}

/** Pick progress ("1/2 bereitgelegt"), Fehlmenge badge and tote code of one pick queue row. */
export function PickQueueProgressCell({ hasShortage, progress, stagingLocationId, stage, returnButton }: PickQueueProgressCellProps) {
  const { t, i18n } = useTranslation('workshop')
  const { data: locations } = useLocations({ enabled: !!stagingLocationId })

  const toteCode = stagingLocationId
    ? locations?.find((location) => location.id === stagingLocationId)?.code
    : undefined

  return (
    <div className='flex max-w-[9rem] flex-col items-end gap-1 sm:max-w-none sm:flex-row sm:flex-wrap sm:items-center' data-testid='pick-queue-progress'>
      {stage === 'RETURN' ? (
        <StatusBadge status='WAITING' label={t('pick.queue.stage.return')} />
      ) : null}
      {stage === 'PLANNED' ? <StatusBadge status='SCHEDULED' label={t('pick.queue.stage.planned')} /> : null}
      {returnButton ? null : (
        <Badge variant='outline' className='tabular-nums'>
          {progress.quantity
            ? t('pick.queue.progress.quantity', {
                picked: formatQuantityLocalized(progress.quantity.picked, i18n.language),
                required: formatQuantityLocalized(progress.quantity.required, i18n.language),
              })
            : t('pick.queue.progress.done', { done: progress.done, total: progress.total })}
        </Badge>
      )}
      {hasShortage ? (
        <span data-testid='pick-queue-shortage'>
          <StatusBadge status='SHORTAGE' label={t('pick.queue.progress.shortage')} />
        </span>
      ) : null}
      {toteCode ? <span className='break-words text-right text-xs text-muted-foreground sm:text-left'>{t('pick.queue.progress.tote', { code: toteCode })}</span> : null}
      {returnButton}
    </div>
  )
}
