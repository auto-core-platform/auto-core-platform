import { useMemo, useState } from 'react'
import type { PlannerBooking } from '@/api/workshop'
import {
  buildAwayDays,
  findAffectedOrderDays,
  findAffectedOrderIds,
  type PlannerEmployeeAway,
} from '@/features/workshop/planner/planner-away'

export function usePlannerAway(
  bookings: PlannerBooking[],
  employeesAway: PlannerEmployeeAway[],
  visibleDates: string[],
  timezone: string,
) {
  const [onlyAffected, setOnlyAffected] = useState(false)
  const datesKey = visibleDates.join(',')
  const awayDays = useMemo(
    () => buildAwayDays(datesKey.split(','), employeesAway),
    [datesKey, employeesAway],
  )
  const affectedIds = useMemo(
    () => findAffectedOrderIds(bookings, datesKey.split(','), employeesAway, timezone),
    [bookings, datesKey, employeesAway, timezone],
  )
  const affectedDayKeys = useMemo(
    () => findAffectedOrderDays(bookings, datesKey.split(','), employeesAway, timezone),
    [bookings, datesKey, employeesAway, timezone],
  )
  const filterActive = onlyAffected && affectedIds.size > 0
  const visibleBookings = useMemo(
    () => (filterActive ? bookings.filter((booking) => affectedIds.has(booking.orderId)) : bookings),
    [bookings, affectedIds, filterActive],
  )

  return {
    awayDays,
    affectedIds,
    affectedDayKeys,
    onlyAffected: filterActive,
    toggleOnlyAffected: () => setOnlyAffected((value) => !value),
    visibleBookings,
  }
}
