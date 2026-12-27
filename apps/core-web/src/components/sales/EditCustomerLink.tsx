import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/** Way from a draft or a refused issuance to the customer data it lacks. */
export function EditCustomerLink({ to }: { to: string }) {
  const { t } = useTranslation('sales')
  return (
    <Link to={to} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
      {t('invoices.draft.editCustomer')}
    </Link>
  )
}
