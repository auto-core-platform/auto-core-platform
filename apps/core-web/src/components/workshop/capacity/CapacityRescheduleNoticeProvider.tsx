import * as React from 'react'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import {
  PlannerRescheduleNoticeContext,
  type RescheduleNoticeTarget,
} from '@/components/workshop/planner/planner-reschedule-notice'

/**
 * Holds "Kunde informieren" on page level: the moved order may leave the shown day. After a move, closing the
 * dialog shows the "moved" message with "Rückgängig" (AUT-3844).
 */
export function CapacityRescheduleNoticeProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = React.useState<RescheduleNoticeTarget | null>(null)
  const close = () => {
    target?.move?.announce()
    setTarget(null)
  }
  return (
    <PlannerRescheduleNoticeContext.Provider value={setTarget}>
      {children}
      <PlannerRescheduleNoticeDialog target={target} onClose={close} />
    </PlannerRescheduleNoticeContext.Provider>
  )
}
