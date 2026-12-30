import { createContext } from 'react'
import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'

/** Day data the booking menu needs to show absence and load per mechanic. Without a provider no menu is shown. */
export type PlannerMechanicContextValue = {
  bookings: PlannerBooking[]
  employeesAway: components['schemas']['PlannerEmployeeAwayDto'][]
  mechanicDays: components['schemas']['PlannerMechanicDayDto'][]
  timezone: string
}

export const PlannerMechanicContext = createContext<PlannerMechanicContextValue | null>(null)
