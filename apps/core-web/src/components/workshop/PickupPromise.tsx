import { useTranslation } from 'react-i18next'
import type { BoardOrder } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import {
  formatBoardCompletedAt,
  getBoardPromiseDelay,
  splitOverdueDuration,
} from '@/pages/workshop/workshop-board-schedule'

function PromiseOverdueBadge({ minutes }: { minutes: number }) {
  const { t } = useTranslation('workshop')
  const { unit, count } = splitOverdueDuration(minutes)
  const label = {
    minutes: () => t('orderCard.promiseOverdueMinutes', { count }),
    hours: () => t('orderCard.promiseOverdueHours', { count }),
    days: () => t('orderCard.promiseOverdueDays', { count }),
  }[unit]()
  return (
    <span data-testid="order-promise-overdue">
      <StatusBadge status="OVERDUE" label={label} />
    </span>
  )
}

/** "Pickup 16:00" on a board card, plus a text mark once the promise of an unfinished order has passed. */
export function PickupPromise({ status, pickupPromisedAt }: Pick<BoardOrder, 'status' | 'pickupPromisedAt'>) {
  const { t } = useTranslation('workshop')
  const nowMs = useNowMinute()
  const stamp = pickupPromisedAt ? formatBoardCompletedAt(pickupPromisedAt, nowMs) : null
  if (!stamp) return null
  const minutes = getBoardPromiseDelay({ status, pickupPromisedAt }, nowMs)
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span data-testid="order-pickup-promise" className="text-xs font-medium text-foreground tabular-nums">
        {t('orderCard.pickupPromised', { time: stamp.day ? `${stamp.day} ${stamp.time}` : stamp.time })}
      </span>
      {minutes !== null && <PromiseOverdueBadge minutes={minutes} />}
    </div>
  )
}
