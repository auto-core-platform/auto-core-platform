import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useLocations } from '@/api/locations'
import { useWorkshopPickAvailability } from '@/api/workshop'
import type { PickProgress } from '../pick-progress'

interface PickQueueProgressCellProps {
  orderId: string
  progress: PickProgress
  stagingLocationId: string | null
}

/** Pick progress ("1/2 bereitgelegt"), Fehlmenge badge and tote code of one pick queue row. */
export function PickQueueProgressCell({ orderId, progress, stagingLocationId }: PickQueueProgressCellProps) {
  const { t } = useTranslation('workshop')
  const { data: availability } = useWorkshopPickAvailability(orderId, true)
  const { data: locations } = useLocations({ enabled: !!stagingLocationId })

  const hasShortage = useMemo(
    () => (availability?.lines ?? []).some((line) => Number(line.shortage) > 0),
    [availability],
  )
  const toteCode = stagingLocationId
    ? locations?.find((location) => location.id === stagingLocationId)?.code
    : undefined

  return (
    <div className='flex flex-wrap items-center gap-1' data-testid='pick-queue-progress'>
      <Badge variant='outline' className='tabular-nums'>
        {t('pick.queue.progress.done', { done: progress.done, total: progress.total })}
      </Badge>
      {hasShortage ? (
        <span data-testid='pick-queue-shortage'>
          <StatusBadge status='SHORTAGE' label={t('pick.queue.progress.shortage')} />
        </span>
      ) : null}
      {toteCode ? <span className='text-xs text-muted-foreground'>{t('pick.queue.progress.tote', { code: toteCode })}</span> : null}
    </div>
  )
}
