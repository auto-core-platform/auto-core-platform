import { createContext, useContext } from 'react'
import type { PartSupplyLine } from '@/api/part-supply'

export interface PartSupplyState {
  lines: ReadonlyMap<string, PartSupplyLine>
  isError: boolean
  retry: () => void
}

/** Null outside a provider (e.g. the new sales order form): nothing is shown there. */
export const PartSupplyContext = createContext<PartSupplyState | null>(null)

export function usePartSupplyState(): PartSupplyState | null {
  return useContext(PartSupplyContext)
}
