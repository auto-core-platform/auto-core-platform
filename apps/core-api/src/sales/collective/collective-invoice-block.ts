import type { Customer } from '@prisma/client';
import { isCustomerBlockedForAction } from '../../customer/customer-block.helpers.js';
import type { OpenDelivery } from './collective-invoice-source.js';

type CollectiveCustomer = OpenDelivery['customer'];

/** The invoice recipient and every different ordering customer, once each. */
export function customersOf(
  recipient: Customer,
  deliveries: readonly OpenDelivery[],
): CollectiveCustomer[] {
  const customers = new Map<string, CollectiveCustomer>([
    [recipient.id, recipient],
  ]);
  for (const { customer } of deliveries) {
    if (!customers.has(customer.id)) customers.set(customer.id, customer);
  }
  return [...customers.values()];
}

export function blockedCustomersOf(
  recipient: Customer,
  deliveries: readonly OpenDelivery[],
): CollectiveCustomer[] {
  return customersOf(recipient, deliveries).filter((customer) =>
    isCustomerBlockedForAction(customer.block_level, 'INVOICING'),
  );
}
