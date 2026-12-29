import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { CUSTOMER_IDENTITY_LABEL_KEY, missingCustomerIdentity } from '@/components/customers/customer-identity'
import { missingNewCustomerFields, type IntakeCustomerMode, type IntakeTab, type NewCustomerForm, type NewCustomerTextField } from '@/features/workshop/intake-form'

export const NEW_CUSTOMER_LABEL_KEY = {
  companyName: 'dialog.companyName',
  vatId: 'dialog.vatId',
  firstName: 'dialog.firstName',
  lastName: 'dialog.lastName',
  email: 'dialog.email',
  phone: 'dialog.phone',
  addressStreet: 'dialog.street',
  addressZip: 'dialog.zip',
  addressCity: 'dialog.city',
} as const satisfies Record<NewCustomerTextField, string>

/**
 * AUT-2479: which customer fields still block the order. An existing customer is completed inline (the saved values
 * are remembered per customer, the search result stays as loaded); a new quick-intake customer needs them in the form.
 */
export function useIntakeCustomerIdentity(params: {
  activeTab: IntakeTab
  customerMode: IntakeCustomerMode
  activeCustomer: Customer | null
  newCustomer: NewCustomerForm
}) {
  const { t: tc } = useTranslation('customers')
  const { t } = useTranslation('workshop')
  const [completed, setCompleted] = useState<Record<string, Partial<Customer>>>({})
  const customer = params.activeCustomer
    ? ({ ...params.activeCustomer, ...completed[params.activeCustomer.id] } as Customer)
    : null
  const missing = customer ? missingCustomerIdentity(customer) : []
  const newCustomerMissing =
    params.activeTab === 'new-vehicle' && params.customerMode === 'new' ? missingNewCustomerFields(params.newCustomer) : []

  const labels = [
    ...missing.map((field) => tc(CUSTOMER_IDENTITY_LABEL_KEY[field])),
    ...newCustomerMissing.map((field) => tc(NEW_CUSTOMER_LABEL_KEY[field])),
  ]
  return {
    customer,
    missing,
    incomplete: missing.length > 0,
    blockedReason: labels.length > 0 ? t('orderIntake.blocked.customerFields', { fields: labels.join(', ') }) : undefined,
    markCompleted: (id: string, patch: Partial<Customer>) => setCompleted((current) => ({ ...current, [id]: { ...current[id], ...patch } })),
    reset: () => setCompleted({}),
  }
}
