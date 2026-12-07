import { createContext } from 'react'

/** Order ids whose reschedule awaits the server (capacity and conflict checks), so their booking shows pending. */
export const PlannerPendingMovesContext = createContext<ReadonlySet<string>>(new Set())

/** Order ids planned for a mechanic who is away on a visible day (AUT-2067). */
export const PlannerAwayOrdersContext = createContext<ReadonlySet<string>>(new Set())
