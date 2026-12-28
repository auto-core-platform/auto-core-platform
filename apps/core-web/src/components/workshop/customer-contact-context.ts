import { createContext } from 'react'

export type CustomerContactRequest = {
  orderId: string
  orderNumber: string
  /** `delay` asks for the new pickup time first. */
  mode: 'inform' | 'delay'
  pickupPromisedAt?: string | null
}

/** Opens the contact dialog of a board card. Null outside the board, where the cards show no contact controls. */
export const CustomerContactContext = createContext<((request: CustomerContactRequest) => void) | null>(null)
