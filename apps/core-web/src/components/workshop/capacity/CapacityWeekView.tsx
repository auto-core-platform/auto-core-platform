import type { WorkshopCapacityWeek } from '@/api/workshop'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { CapacityDayView } from './CapacityDayView'
import { CapacityWeekGrid } from './CapacityWeekGrid'

/** Below this width the 7-day grid does not fit without sideways scrolling. */
const DAY_VIEW_BELOW = 1024

export function CapacityWeekView({ week }: { week: WorkshopCapacityWeek }) {
  const dayView = useIsBelowWidth(DAY_VIEW_BELOW)
  return dayView ? <CapacityDayView week={week} /> : <CapacityWeekGrid week={week} />
}
