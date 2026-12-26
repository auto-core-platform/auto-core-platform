import { useCallback, useState } from 'react'

/** Date the team calendar was asked to show; `request` makes a repeated click count again. */
export type LeaveCalendarFocus = { date: string; request: number }

/** Jumps from an open request to its month (and week on narrow screens) in the team calendar below. */
export function useShowLeavePeriod(goToMonth: (month: string) => void) {
  const [focus, setFocus] = useState<LeaveCalendarFocus | undefined>(undefined)
  const showPeriod = useCallback(
    (startOn: string) => {
      goToMonth(startOn.slice(0, 7))
      setFocus((current) => ({ date: startOn, request: (current?.request ?? 0) + 1 }))
      document.getElementById('team-leave-heading')?.scrollIntoView({ block: 'start' })
    },
    [goToMonth],
  )
  return { focus, showPeriod }
}
