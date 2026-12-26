import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { customerBlockOf } from '@/components/customers/CustomerBlockOverrideControl'
import { CustomerBlockBadge, isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

/** AUT-4624: a block that came during the work stops nothing, but shows before more work is approved. */
export function OrderBlockNotice({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const parties = [
    { role: 'customer' as const, customer: order.customer },
    { role: 'payer' as const, customer: order.bill_to_customer },
  ].flatMap(({ role, customer }) => {
    const block = customerBlockOf(customer)
    return customer && isCustomerBlocked(block.blockLevel) ? [{ role, customer, ...block }] : []
  })
  if (parties.length === 0) return null

  return (
    <div role='alert' className='space-y-2 rounded-md border border-destructive/30 bg-card p-3 text-sm' data-testid='order-block-notice'>
      {parties.map(({ role, customer, blockLevel, blockReason }) => (
        <div key={role} className='space-y-1'>
          <div className='font-medium break-words'>
            {t(role === 'payer' ? 'orderBlock.payer' : 'orderBlock.customer', { name: getCustomerDisplayName(customer) ?? '' })}
          </div>
          <CustomerBlockBadge blockLevel={blockLevel} blockReason={blockReason} />
          {order.block_exception_customer_ids?.includes(customer.id) && (
            <div className='text-muted-foreground'>{t('orderBlock.exception')}</div>
          )}
        </div>
      ))}
    </div>
  )
}
