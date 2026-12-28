import { BoardReassignControl } from './BoardReassignControl'
import type { WorkshopBoardColumnModel } from './workshop-board-model'

/** Only a column of a mechanic on booked leave offers the bulk handover; presence exists on mechanic lanes only. */
export function boardReassignAction(column: WorkshopBoardColumnModel, canAssign: boolean, date: string | undefined) {
  if (!canAssign || column.presence?.presenceStatus !== 'ON_LEAVE') return undefined
  return <BoardReassignControl mechanicId={column.id} date={date} />
}
