import { useState, type ReactNode } from 'react'
import { CustomerContactDialog } from './CustomerContactDialog'
import { CustomerContactContext, type CustomerContactRequest } from './customer-contact-context'

/** One dialog for all cards, outside the draggable cards so typing in it never starts a drag. */
export function CustomerContactProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<CustomerContactRequest | null>(null)
  return (
    <CustomerContactContext.Provider value={setRequest}>
      {children}
      {request && <CustomerContactDialog request={request} onClose={() => setRequest(null)} />}
    </CustomerContactContext.Provider>
  )
}
