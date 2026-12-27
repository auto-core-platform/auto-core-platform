import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import { Button } from '@/components/ui/button'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import type { PayerBlock } from '@/features/workshop/use-payer-block'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

/** AUT-3337: the blocked recipient of a new order, with the ways out: another payer, the customer, or an exception. */
export function SalesOrderCreatePayerBlock({ customer, block }: { customer: Customer | null; block: PayerBlock }) {
  const { t } = useTranslation('sales')
  if (!block.refusal || !customer) return null

  return (
    <div className="col-span-full space-y-2">
      {/* The notice reads the workshop texts, which the sales route does not load. */}
      <LazyNamespaceContentGate namespaces={['workshop']}>
        <PayerBlockNotice block={block} />
      </LazyNamespaceContentGate>
      {block.otherPayer?.id !== customer.id && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 sm:min-h-9"
          data-action-exempt="ui-state"
          onClick={() => block.setOtherPayer({ id: customer.id, name: getCustomerDisplayName(customer) ?? '' })}
        >
          {t('orders.create.payerBlock.customerPays')}
        </Button>
      )}
    </div>
  )
}
