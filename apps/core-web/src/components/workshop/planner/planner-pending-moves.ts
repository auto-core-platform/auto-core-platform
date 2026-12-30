import { createContext } from 'react'

/** Order ids whose reschedule awaits the server (capacity and conflict checks), so their booking shows pending. */
export const PlannerPendingMovesContext = createContext<ReadonlySet<string>>(new Set())

/** Order ids planned for a mechanic who is away on a visible day (AUT-2067). */
export const PlannerAwayOrdersContext = createContext<ReadonlySet<string>>(new Set())

/** Order ids matching the planner search; their cards are highlighted (AUT-2082). */
export const PlannerHighlightContext = createContext<ReadonlySet<string>>(new Set())

/** Affected order ids while the "nur betroffene" filter highlights them; null while it is off (AUT-4138). */
export const PlannerAffectedFocusContext = createContext<ReadonlySet<string> | null>(null)
