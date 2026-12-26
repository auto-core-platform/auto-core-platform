import type { WorkshopOrder } from '@/api/types'
import { customerBlockOf } from '@/components/customers/CustomerBlockOverrideControl'

/** AUT-4588: who pays the order, approves the estimate and which numbers the payer asks for. */
export type PayerOrder = Pick<
  WorkshopOrder,
  | 'customer'
  | 'bill_to_customer'
  | 'bill_to_customer_id'
  | 'approver_kind'
  | 'approver_customer'
  | 'payer_order_number'
  | 'payer_approval_number'
  | 'payer_approval_date'
>

export function payerOf(order: PayerOrder) {
  return order.bill_to_customer_id ? (order.bill_to_customer ?? null) : (order.customer ?? null)
}

/** The customer the estimate is sent to: the driver, the payer or another contact. */
export function estimateRecipientOf(order: PayerOrder) {
  const chosen =
    order.approver_kind === 'PAYER'
      ? order.bill_to_customer
      : order.approver_kind === 'CONTACT'
        ? order.approver_customer
        : null
  return chosen ?? order.customer ?? null
}

/** The recipient for the estimate card, with the block of the order's customer: that one the API checks on create. */
export function estimateCardCustomerOf(order: PayerOrder) {
  const recipient = estimateRecipientOf(order)
  if (!recipient) return null
  const { blockLevel, blockReason } = customerBlockOf(order.customer)
  return { ...recipient, block_level: blockLevel, block_reason: blockReason }
}

export function missingPayerReferences(order: PayerOrder) {
  const payer = payerOf(order)
  return {
    orderNumber: Boolean(payer?.requires_order_number && !order.payer_order_number),
    approval: Boolean(payer?.requires_approval && !order.payer_approval_number),
  }
}

/** A private order has no payer field: nothing of this shows until the payer or an approval is involved. */
export function hasPayerApprovalContext(order: PayerOrder): boolean {
  const payer = payerOf(order)
  return Boolean(
    order.bill_to_customer_id ||
      (order.approver_kind && order.approver_kind !== 'CUSTOMER') ||
      payer?.requires_order_number ||
      payer?.requires_approval ||
      order.payer_order_number ||
      order.payer_approval_date,
  )
}
