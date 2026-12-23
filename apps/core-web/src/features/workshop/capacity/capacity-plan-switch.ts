import * as React from 'react'

/**
 * Set while the capacity page shows another site than the active one (AUT-3823): the planner only works on the
 * active site, so "Planen" hands its planner link to this callback, which asks before the site is switched.
 * Null on the active site, where "Planen" stays a plain link.
 */
export const CapacityPlanSwitchContext = React.createContext<((plannerHref: string) => void) | null>(null)
