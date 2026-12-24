import { useTranslation } from 'react-i18next'
import { CustomerBlockBadge, isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'

/** Block and reason of a customer with what it means for the order; nothing for a customer that is not blocked. */
export function SalesOrderBlockNotice({
  blockLevel,
  blockReason,
}: {
  blockLevel?: string | null
  blockReason?: string | null
}) {
  const { t } = useTranslation('sales')
  if (!isCustomerBlocked(blockLevel)) return null

  return (
    <div className="space-y-1" data-testid="sales-order-customer-block">
      <CustomerBlockBadge blockLevel={blockLevel} blockReason={blockReason} />
      <p className="text-xs text-destructive">
        {t(blockLevel === 'ALL' ? 'orders.block.noNewOrder' : 'orders.block.invoiceRefused')}
      </p>
    </div>
  )
}
