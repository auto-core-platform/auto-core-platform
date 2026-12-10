import type { WorkshopCapacityBay, WorkshopCapacityCell, WorkshopCapacityOrder, WorkshopCapacityWeek } from '@/api/workshop'
import { buildMoveOptions, listSpaceOnSameDay } from '@/features/workshop/capacity/capacity-move'
import { useCapacityOrderMove } from './use-capacity-order-move'

/** Plan link, space hint and move menu props of a bay cell; shared by the week grid and the phone/tablet day view. */
export function useCapacityCellActions(week: WorkshopCapacityWeek) {
  const { move, movingId } = useCapacityOrderMove(week.timezone, week.today)
  return (bay: WorkshopCapacityBay, cell: WorkshopCapacityCell) => ({
    bayId: bay.id,
    space: cell.isOverbooked ? listSpaceOnSameDay(week, bay.id, cell.date) : [],
    moveOptionsFor:
      bay.isActive === false || cell.date < week.today
        ? undefined
        : (order: WorkshopCapacityOrder) => buildMoveOptions(week, bay.id, cell.date, order),
    movingId,
    onMove: move,
  })
}
