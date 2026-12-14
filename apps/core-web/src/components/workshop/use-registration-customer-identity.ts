import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import { CUSTOMER_IDENTITY_LABEL_KEY, missingCustomerIdentity } from '@/components/customers/customer-identity'

/**
 * AUT-2479: the holder customer a registration document created has only the name. Until Straße, PLZ and Ort are
 * there the check-in cannot start, so the missing fields are named under the button and completed inline.
 */
export function useRegistrationCustomerIdentity(customerId: string | null | undefined, enabled: boolean) {
  const { t } = useTranslation('workshop')
  const { t: tc } = useTranslation('customers')
  const [completed, setCompleted] = useState<Partial<Customer>>({})
  const query = useCustomer<Customer>(enabled && customerId ? customerId : '')
  const customer = query.data ? ({ ...query.data, ...completed } as Customer) : null
  const missing = customer ? missingCustomerIdentity(customer) : []
  const labels = missing.map((field) => tc(CUSTOMER_IDENTITY_LABEL_KEY[field]))
  return {
    customer,
    missing,
    blockedReason: labels.length > 0 ? t('orderIntake.blocked.customerFields', { fields: labels.join(', ') }) : undefined,
    markCompleted: (_id: string, patch: Partial<Customer>) => setCompleted((current) => ({ ...current, ...patch })),
  }
}
