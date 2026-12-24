import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/** Way from a refused issuance to the number series that caused it. */
export function InvoiceNumberSettingsLink({ to }: { to: string }) {
  const { t } = useTranslation('common')
  return (
    <Link to={to} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
      {t('invoiceNumber.openSettings')}
    </Link>
  )
}
