import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { missingPayerReferences, type PayerOrder } from '@/features/workshop/payer-references'

/** AUT-4588: reminds at check-in of the numbers the payer asks for; the invoice stops without them. */
export function PayerReferenceHint({ order }: { order: PayerOrder & Pick<WorkshopOrder, 'id' | 'status'> }) {
  const { t } = useTranslation('workshop')
  const missing = missingPayerReferences(order)
  if (order.status === 'INVOICED' || order.status === 'CANCELLED') return null
  if (!missing.orderNumber && !missing.approval) return null
  return (
    <div role='alert' className='mb-3 rounded-md border border-warning p-3 text-sm' data-testid='check-in-payer-hint'>
      <ul>
        {missing.orderNumber && <li>{t('payerApproval.missingOrderNumber')}</li>}
        {missing.approval && <li>{t('payerApproval.missingApproval')}</li>}
      </ul>
      <Link to={`/workshop/orders/${order.id}`} className='inline-flex min-h-11 items-center font-medium underline'>
        {t('payerApproval.toOrder')}
      </Link>
    </div>
  )
}
