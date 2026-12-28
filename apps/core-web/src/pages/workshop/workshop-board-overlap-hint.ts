import type { TFunction } from 'i18next'
import { formatBoardScheduleWindow } from './workshop-board-schedule'

export type AssignedOverlaps = {
  mechanicOverlaps?: { orderNumber: string; startAt: string; endAt: string }[]
}

/** For a move onto a mechanic who already has an appointment at that time: which order, and when (AUT-3754). */
export function mechanicOverlapHint(t: TFunction<'workshop'>, updated: AssignedOverlaps | undefined): string | undefined {
  const overlaps = updated?.mechanicOverlaps
  if (!overlaps?.length) return undefined
  const orders = overlaps.map(({ orderNumber, startAt, endAt }) => {
    const window = formatBoardScheduleWindow(
      { status: 'SCHEDULED', scheduledStartAt: startAt, scheduledEndAt: endAt },
      Date.now(),
    )
    return t('board.overlapOrder', { orderNumber, window })
  })
  return t('board.overlapHint', { orders: orders.join(', ') })
}
