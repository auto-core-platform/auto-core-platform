import { useTranslation } from 'react-i18next'
import { formatBoardCompletedAt } from '@/pages/workshop/workshop-board-schedule'

/** "fertig seit 14:30", with the date when it was not today. Nothing for an invalid stamp. */
export function BoardDoneSince({ completedAt, nowMs, className }: { completedAt: string; nowMs: number; className: string }) {
  const { t } = useTranslation('workshop')
  const stamp = formatBoardCompletedAt(completedAt, nowMs)
  if (!stamp) return null
  return (
    <span data-testid="order-done-since" className={className}>
      {stamp.day
        ? t('board.completed.readyOn', { date: stamp.day, time: stamp.time })
        : t('board.completed.readyAt', { time: stamp.time })}
    </span>
  )
}
