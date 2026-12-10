import * as React from 'react'

/**
 * True while the capacity page shows a site other than the active one (AUT-1910):
 * order links and the free-slot search work on the active site only, so the
 * grid is read-only there.
 */
export const CapacityReadOnlyContext = React.createContext(false)
