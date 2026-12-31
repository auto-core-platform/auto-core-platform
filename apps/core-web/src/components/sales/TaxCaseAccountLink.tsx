import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/** Way from a refused issuance to the missing revenue account of its tax case; nothing without a path. */
export function TaxCaseAccountLink({ to }: { to: string | undefined }) {
  const { t } = useTranslation('common')
  if (!to) return null
  return (
    <Link to={to} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
      {t('taxCaseAccount.open')}
    </Link>
  )
}
