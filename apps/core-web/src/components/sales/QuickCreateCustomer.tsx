import type { Customer } from '@/api/types'
import { CustomerDialog } from '@/components/customers/CustomerDialog'

export interface QuickCreateCustomerProps {
  /** Start values from the search; open while set. */
  values: Partial<Customer> | null
  onClose: () => void
  onCreated: (customer: Customer) => void
}

/**
 * The existing customer dialog, filled from what was typed into the picker.
 * A picker can sit inside a form (vehicle dialog). React passes events up through the dialog's portal, so the
 * customer form's submit stops here: it must not also submit the surrounding form (AUT-3643).
 */
export function QuickCreateCustomer({ values, onClose, onCreated }: QuickCreateCustomerProps) {
  if (!values) return null
  return (
    <div className="contents" onSubmit={(event) => event.stopPropagation()}>
      <CustomerDialog open initialValues={values} onOpenChange={(next) => { if (!next) onClose() }} onCreated={onCreated} />
    </div>
  )
}
