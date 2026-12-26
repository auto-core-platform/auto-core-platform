import { orderPayerRecordOf } from '../invoices/payer/order-payer.js';
import type { WorkshopApproverKind } from '@prisma/client';

/**
 * AUT-4588: who approves and therefore gets the estimate: the order's customer (the driver), the payer or another
 * contact. Without the chosen record it stays the customer.
 */
export function resolveEstimateRecipient<T extends object>(order: {
  approver_kind?: WorkshopApproverKind | null;
  customer: T | null;
  bill_to_customer?: T | null;
  approver_customer?: T | null;
}): T | null {
  if (order.approver_kind === 'PAYER') {
    return orderPayerRecordOf(order);
  }
  if (order.approver_kind === 'CONTACT') {
    return order.approver_customer ?? order.customer;
  }
  return order.customer;
}
