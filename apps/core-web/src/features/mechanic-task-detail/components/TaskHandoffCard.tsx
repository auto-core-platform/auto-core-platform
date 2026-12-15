import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MechanicQueueItem } from '@/api/mechanic'
import { openPartsCount } from '../hooks/useSiblingTasks'

type TaskHandoffCardProps = {
  nextTask: MechanicQueueItem | undefined
  pending: boolean
  onStartNext: (taskId: string) => void
  onToQueue: () => void
}

/** Shown after "Abschließen": offers the next task on the vehicle, or says the order is finished. */
export function TaskHandoffCard({ nextTask, pending, onStartNext, onToQueue }: TaskHandoffCardProps) {
  const { t } = useTranslation('workshop')
  const openParts = nextTask ? openPartsCount(nextTask) : 0

  return (
    <Card role="status" className="border-primary">
      <CardContent className="space-y-3 pt-6">
        <p className="text-sm font-medium">
          {nextTask
            ? t('mechanic.taskDetail.handoff.next', { title: nextTask.taskTitle })
            : t('mechanic.taskDetail.handoff.noMoreTasks')}
        </p>
        {openParts > 0 && (
          <p className="text-sm font-medium text-warning">{t('mechanic.queue.parts.open', { count: openParts })}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {nextTask && (
            <Button variant={openParts > 0 ? 'outline' : 'default'} className="min-h-11" disabled={pending} onClick={() => onStartNext(nextTask.taskId)}>
              {t('mechanic.taskDetail.handoff.startNext')}
            </Button>
          )}
          <Button variant={openParts > 0 ? 'default' : 'outline'} className="min-h-11" onClick={onToQueue}>
            {t('mechanic.taskDetail.handoff.toQueue')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
