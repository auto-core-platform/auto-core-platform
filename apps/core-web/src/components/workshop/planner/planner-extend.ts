import { createContext } from 'react'
import type { PlannerBooking } from '@/api/workshop'

/** Moves the end of a booking; the server checks bay conflicts and rejects shorter windows for running orders. */
export type PlannerExtendHandler = (booking: PlannerBooking, endIso: string) => void

export const PlannerExtendContext = createContext<PlannerExtendHandler | undefined>(undefined)

/** Prolongs a window by whole minutes. */
export function extendEndByMinutes(endIso: string, minutes: number): string {
  return new Date(new Date(endIso).getTime() + minutes * 60_000).toISOString()
}

/** Statuses whose end can be moved from the planner card. */
export const EXTENDABLE_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']
