import type { Customer } from '@/api/types'
import { CustomerBlockOverrideControl } from '@/components/customers/CustomerBlockOverrideControl'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import type { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'

/** Under the selected customer: a full block offers the owner override, an invoicing block only warns. */
export function SalesOrderCreateCustomerBlock({
  customer,
  block,
}: {
  customer: Customer | null
  block: ReturnType<typeof useSalesOrderCreateBlock>
}) {
  if (!block.blocked) {
    return <SalesOrderBlockNotice blockLevel={customer?.block_level} blockReason={customer?.block_reason} />
  }
  return (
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
  )
}
