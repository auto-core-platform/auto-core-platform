import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import { useWarrantyReadiness } from '@/api/warranty-brands'
import { useActionAccess } from '@/features/actions/use-action-access'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { useWarrantyFieldName } from './use-field-name'
import { fieldNames } from './warranty-field-meta'

/** Before the car leaves: what finished warranty work still lacks. It never stops the handover. */
export function WarrantyReadinessNotice({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const fieldName = useWarrantyFieldName()
  const allowed = can(useActionAccess(), 'warranty_claim.read')
  const readiness = useWarrantyReadiness(allowed ? orderId : '')
  const entries = readiness.data?.data ?? []
  if (entries.length === 0) return null
  return (
    <ul role="alert" data-testid="warranty-readiness" className="space-y-1 rounded-md border border-warning px-4 py-3 text-sm">
      {entries.map((entry) => (
        <li key={entry.claimId} className="flex flex-wrap items-center gap-x-3">
          <span>{t('warranty.brand.missing', { fields: fieldNames(entry.missing, fieldName) })}</span>
          <Link
            to={`/workshop/orders/${orderId}/garantie-kulanz?${WARRANTY_CLAIM_SEARCH_PARAM}=${entry.claimId}`}
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
          >
            {t('warranty.billing.review')}
          </Link>
        </li>
      ))}
    </ul>
  )
}
