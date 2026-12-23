import type { Customer } from '@/api/types'
import { CustomerBlockOverrideControl } from '@/components/customers/CustomerBlockOverrideControl'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import type { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'

/** Under the selected customer: the overdue hint, then a full block offers the owner override and an invoicing block only warns. */
export function SalesOrderCreateCustomerBlock({
  customer,
  block,
}: {
  customer: Customer | null
  block: ReturnType<typeof useSalesOrderCreateBlock>
}) {
  return (
    <>
      <OverdueInvoicesHint customerId={customer?.id} />
      {block.blocked ? (
        <CustomerBlockOverrideControl
          blockLevel={customer?.block_level}
          blockReason={customer?.block_reason}
          isOwner={block.override.isOwner}
          overrideEnabled={block.override.overrideEnabled}
          onOverrideEnabledChange={block.override.setOverrideEnabled}
          overrideReason={block.override.overrideReason}
          onOverrideReasonChange={block.override.setOverrideReason}
          idPrefix="sales-order-block-override"
        />
      ) : (
        <SalesOrderBlockNotice blockLevel={customer?.block_level} blockReason={customer?.block_reason} />
      )}
    </>
  )
}
