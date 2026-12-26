import { customerBlockOf } from '@/components/customers/CustomerBlockOverrideControl'
import type { WorkshopOrder } from '@/api/types'

/** AUT-4624: the customer's block as it counts for invoicing; nothing once this order has an exception for it. */
export function invoiceBlockOf(order: WorkshopOrder | undefined): ReturnType<typeof customerBlockOf> {
  const customerId = order?.customer?.id
  if (customerId && order.block_exception_customer_ids?.includes(customerId)) return {}
  return customerBlockOf(order?.customer)
}
