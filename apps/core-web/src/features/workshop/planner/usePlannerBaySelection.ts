import { useState } from 'react'

/**
 * The bay of the planner sheet. A bay the active site does not have (a link built for another site, AUT-3823) counts
 * as not chosen, so it can neither be saved nor checked, and is reported as `unknownBay`.
 */
export function usePlannerBaySelection(bays: ReadonlyArray<{ id: string }>, baysLoading: boolean) {
  const [chosenBayId, setBayId] = useState('')
  const unknownBay = !baysLoading && chosenBayId !== '' && !bays.some((bay) => bay.id === chosenBayId)
  return { bayId: unknownBay ? '' : chosenBayId, setBayId, unknownBay }
}
