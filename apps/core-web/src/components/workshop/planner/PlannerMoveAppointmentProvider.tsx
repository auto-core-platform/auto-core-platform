import * as React from 'react'
import type { PlannerBooking } from '@/api/workshop'
import { MoveAppointmentDialog } from '@/components/workshop/reschedule/MoveAppointmentDialog'
import { PlannerMoveAppointmentContext, plannerMoveTarget } from './planner-move-appointment'
import {
  PlannerRescheduleNoticeContext,
  movesCustomerAppointment,
  rescheduleNoticeTarget,
  toldTimeChanged,
} from './planner-reschedule-notice'

/** Holds the dialog on page level: the moved card may leave the visible week. */
export function PlannerMoveAppointmentProvider({ children }: { children: React.ReactNode }) {
  const [moving, setMoving] = React.useState<{ booking: PlannerBooking; timezone: string } | null>(null)
  const openRescheduleNotice = React.useContext(PlannerRescheduleNoticeContext)
  const open = React.useCallback(
    (booking: PlannerBooking, timezone: string) => setMoving({ booking, timezone }),
    [],
  )
  return (
    <PlannerMoveAppointmentContext.Provider value={open}>
      {children}
      <MoveAppointmentDialog
        target={moving ? plannerMoveTarget(moving.booking) : null}
        timezone={moving?.timezone ?? ''}
        onClose={() => setMoving(null)}
        onMoved={(_target, window, saved) => {
          if (moving && movesCustomerAppointment(moving.booking, window.startAt) && toldTimeChanged(moving.booking, saved)) {
            openRescheduleNotice?.(rescheduleNoticeTarget(moving.booking))
          }
        }}
      />
    </PlannerMoveAppointmentContext.Provider>
  )
}
