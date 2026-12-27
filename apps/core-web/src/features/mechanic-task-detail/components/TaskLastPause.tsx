import { useTranslation } from 'react-i18next'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatDateTime } from '@/lib/format'
import { lastPauseReason } from '../last-pause'

/** AUT-3200: who interrupted the work, when and why. */
export function TaskLastPause({ task }: { task: MechanicTaskDetail }) {
  const { t } = useTranslation('workshop')
  const pause = task.lastPause
  // A start updates these fields before the refetch drops `lastPause`.
  if (!pause || task.hasOpenLaborEntry || task.taskStatus === 'DONE') return null

  const time = formatDateTime(pause.pausedAt)
  const reason = lastPauseReason(pause, t)
  const name = pause.predecessorName
  let text: string | null = null
  if (name && reason) text = t('mechanic.taskDetail.lastPause.pausedBy', { name, time, reason })
  else if (name) text = t('mechanic.taskDetail.lastPause.handedOver', { name, time })
  else if (reason) text = t('mechanic.taskDetail.lastPause.paused', { time, reason })
  if (!text) return null

  return (
    <p data-testid="task-last-pause" className="mt-2 text-sm font-medium break-words">
      {text}
    </p>
  )
}
