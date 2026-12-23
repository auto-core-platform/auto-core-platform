import { useTranslation } from 'react-i18next'
import { useCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'

export type BuyerBlock = { blocked: boolean; reason: string }

/** Block state of the chosen buyer, read from the customer record: the picked or stored copy can be stale. */
export function useBuyerBlock(customerId: string | undefined, enabled = true): BuyerBlock {
  const { data } = useCustomer<Customer>(enabled ? (customerId ?? '') : '')
  const blocked = enabled && isCustomerBlocked(data?.block_level)
  return { blocked, reason: blocked ? (data?.block_reason?.trim() ?? '') : '' }
}

/** "Customer blocked" with the reason, under the buyer picker. */
export function BuyerBlockNotice({ block }: { block: BuyerBlock }) {
  const { t } = useTranslation('vehicleStock')
  if (!block.blocked) return null
  return (
    <p role="status" data-testid="buyer-blocked" className="text-sm font-medium break-words text-destructive">
      {block.reason ? t('sale.buyerBlockedReason', { reason: block.reason }) : t('sale.buyerBlocked')}
    </p>
  )
}
