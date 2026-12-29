import { createContext, useContext } from 'react'
import type { PartLineStock, PartSupplyLine, PartSupplyOrder } from '@/api/part-supply'

export type SupplyOrder = PartSupplyOrder & {
  /** Delivery is expected after the day the car is promised to the customer. */
  afterPromised: boolean
}
export type SupplyLine = Omit<PartSupplyLine, 'orders'> & { orders: SupplyOrder[] }

export interface PartSupplyState {
  lines: ReadonlyMap<string, SupplyLine>
  /** Open part lines the site cannot cover (AUT-4742); null while unknown (loading, failed, outdated). */
  missingLineIds: ReadonlySet<string> | null
  /** Where open part lines stand (AUT-4057); empty while unknown. */
  stock: ReadonlyMap<string, PartLineStock>
  isError: boolean
  retry: () => void
}

/** Null outside a provider (e.g. the new sales order form): nothing is shown there. */
export const PartSupplyContext = createContext<PartSupplyState | null>(null)

export function usePartSupplyState(): PartSupplyState | null {
  return useContext(PartSupplyContext)
}
