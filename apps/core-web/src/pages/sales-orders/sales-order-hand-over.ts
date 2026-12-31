import { translateApiError } from '@/api/api-error'
import type { SalesOrder } from '@/api/types'
import { customerBlockOf } from '@/components/customers/CustomerBlockOverrideControl'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'

/** Why a freshly loaded order is no longer offered for the handover, in the words of the server. */
export function handOverRefusal({ status }: Pick<SalesOrder, 'status'>): string {
  const code = status === 'DELIVERED' ? 'SALES_ORDER_ALREADY_DELIVERED' : 'SALES_ORDER_HANDOVER_NOT_POSSIBLE'
  return translateApiError({ response: { status: 409, data: { code } } })
}

/** The block that stops the handover: of the payer, else of the customer; null when neither is blocked. */
export function handOverBlockOf({ bill_to_customer: payer, customer }: Pick<SalesOrder, 'bill_to_customer' | 'customer'>) {
  return [payer, customer].map(customerBlockOf).find(({ blockLevel }) => isCustomerBlocked(blockLevel)) ?? null
}
