import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { safeReturnPath } from '@/lib/safe-return-path'

/** Shown when an invoice draft sent the user here to complete the customer. */
export function ReturnToDraftLink() {
  const { t } = useTranslation('customers')
  const [params] = useSearchParams()
  const returnTo = safeReturnPath(params.get('returnTo'))
  if (!returnTo?.startsWith('/sales/invoices/')) return null
  return (
    <Link to={returnTo} className='inline-flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-2'>
      <ArrowLeft className='h-4 w-4' aria-hidden />
      {t('detail.backToDraft')}
    </Link>
  )
}
