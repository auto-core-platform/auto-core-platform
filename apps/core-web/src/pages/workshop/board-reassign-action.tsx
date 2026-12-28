import { BoardReassignControl } from './BoardReassignControl'
import type { WorkshopBoardColumnModel } from './workshop-board-model'

/** Only a column of a mechanic on full-day leave offers the bulk handover; presence exists on mechanic lanes only. */
export function boardReassignAction(column: WorkshopBoardColumnModel, canAssign: boolean, date: string | undefined) {
  const presence = column.presence
  const halfDay = presence?.leaveDayPart === 'MORNING' || presence?.leaveDayPart === 'AFTERNOON'
  if (!canAssign || presence?.presenceStatus !== 'ON_LEAVE' || halfDay) return undefined
  return <BoardReassignControl mechanicId={column.id} date={date} />
}
