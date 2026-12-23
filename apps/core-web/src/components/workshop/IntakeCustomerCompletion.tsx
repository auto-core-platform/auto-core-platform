import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Customer } from '@/api/types'
import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { CUSTOMER_IDENTITY_LABEL_KEY, type CustomerIdentityField } from '@/components/customers/customer-identity'
import { getErrorMessage } from '@/lib/error-utils'
import { useCompanyCountry } from '@/components/customers/use-company-country'
import { RequiredField } from './IntakeRequiredField'

/**
 * AUT-2479: an existing customer without full names or address cannot get an order. The missing fields are asked
 * inline ("Kundendaten ergänzen"); saving updates the customer and the order can then be created.
 */
export function IntakeCustomerCompletion({
  customer,
  missing,
  onCompleted,
}: {
  customer: Customer | null
  missing: CustomerIdentityField[]
  onCompleted: (id: string, patch: Partial<Customer>) => void
}) {
  if (!customer || missing.length === 0) return null
  return <CompletionForm key={customer.id} customer={customer} missing={missing} onCompleted={(patch) => onCompleted(customer.id, patch)} />
}

/** The visible line under the disabled create button that names the missing customer fields. */
export function IntakeBlockedReason({ reason }: { reason?: string }) {
  if (!reason) return null
  return (
    <p role="status" className="shrink-0 text-xs text-destructive sm:text-right" data-testid="intake-blocked-reason">
      {reason}
    </p>
  )
}

function CompletionForm({
  customer,
  missing,
  onCompleted,
}: {
  customer: Customer
  missing: CustomerIdentityField[]
  onCompleted: (patch: Partial<Customer>) => void
}) {
  const { t } = useTranslation('workshop')
  const { t: tc } = useTranslation('customers')
  const update = useUpdateCustomer()
  const companyCountry = useCompanyCountry()
  const [values, setValues] = useState<Partial<Record<CustomerIdentityField, string>>>({})
  const filled = missing.every((field) => (values[field] ?? '').trim() !== '')

  async function save() {
    const patch: Partial<Customer> = {}
    for (const field of missing) patch[field] = (values[field] ?? '').trim()
    if (!(customer.address_country ?? '').trim() && companyCountry) patch.address_country = companyCountry
    try {
      await update.mutateAsync({ id: customer.id, data: patch })
      onCompleted(patch)
    } catch (error) {
      toast.error(getErrorMessage(error, t('orderIntake.completeCustomer.saveFailed')))
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-destructive/40 p-3" data-testid="intake-customer-completion">
      <div className="text-sm font-medium">{t('orderIntake.completeCustomer.title')}</div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {missing.map((field) => (
          <RequiredField
            key={field}
            className={field === 'address_street' ? 'md:col-span-2' : undefined}
            label={tc(CUSTOMER_IDENTITY_LABEL_KEY[field])}
            value={values[field] ?? ''}
            onChange={(value) => setValues((current) => ({ ...current, [field]: value }))}
          />
        ))}
      </div>
      <Button type="button" onClick={() => void save()} disabled={!filled || update.isPending}>
        {t('orderIntake.completeCustomer.save')}
      </Button>
    </div>
  )
}
