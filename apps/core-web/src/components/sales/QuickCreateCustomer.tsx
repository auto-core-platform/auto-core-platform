import type { Customer } from '@/api/types'
import { CustomerDialog } from '@/components/customers/CustomerDialog'

export interface QuickCreateCustomerProps {
  /** Start values from the search; open while set. */
  values: Partial<Customer> | null
  onClose: () => void
  onCreated: (customer: Customer) => void
}

/** The existing customer dialog, filled from what was typed into the picker. */
export function QuickCreateCustomer({ values, onClose, onCreated }: QuickCreateCustomerProps) {
  if (!values) return null
  return <CustomerDialog open initialValues={values} onOpenChange={(next) => { if (!next) onClose() }} onCreated={onCreated} />
}
