import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getBadRequestFields, getErrorMessage, normalizeApiError } from '@/api/api-error'
import { parseEmailTakenCustomer } from './customer-email-taken'

const VAT_ID_INVALID_CODE = 'CUSTOMER_VAT_ID_INVALID'
const NAME_REQUIRED_CODE = 'CUSTOMER_NAME_REQUIRED'
const NAME_FIELDS: ReadonlySet<string> = new Set(['first_name', 'last_name', 'company_name'])

function EmailTakenNotice({ error, customerId }: { error: unknown; customerId: string }) {
  const { t } = useTranslation('customers')
  return (
    <span data-testid='customer-email-taken'>
      {getErrorMessage(error)}{' '}
      <Link
        to={`/customers/${customerId}`}
        className='font-medium underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
      >
        {t('dialog.openExisting')}
      </Link>
    </span>
  )
}

function ValidationText({ error, field }: { error: unknown; field: string }) {
  const { t } = useTranslation('customers')
  const normalized = normalizeApiError(error)
  if (normalized?.code === VAT_ID_INVALID_CODE) return <>{getErrorMessage(error)}</>
  if (normalized?.code === NAME_REQUIRED_CODE) return <>{t(field === 'company_name' ? 'dialog.errors.companyNameRequired' : 'dialog.errors.namesRequired')}</>
  return <>{t(field === 'email' ? 'dialog.errors.email' : 'dialog.errors.invalid')}</>
}

/** True when a refused edit names a reason that is shown at the field (taken e-mail, invalid UID, a 400 on this field). */
export function hasCustomerFieldError(error: unknown, field: string): boolean {
  if (parseEmailTakenCustomer(error)) return field === 'email'
  const normalized = normalizeApiError(error)
  if (normalized?.code === VAT_ID_INVALID_CODE) return field === 'vat_id'
  if (normalized?.code === NAME_REQUIRED_CODE) return NAME_FIELDS.has(field)
  if (normalized?.status !== 400) return false
  return getBadRequestFields(error).includes(field) || normalized.violations.some((issue) => issue.field === field)
}

/** InlineEdit hook: the reason of a refused customer field edit, or null to leave the error to the toast. */
export function describeCustomerFieldError(error: unknown, field: string): ReactNode {
  const taken = field === 'email' ? parseEmailTakenCustomer(error) : null
  if (taken) return <EmailTakenNotice error={error} customerId={taken.id} />
  return hasCustomerFieldError(error, field) ? <ValidationText error={error} field={field} /> : null
}
