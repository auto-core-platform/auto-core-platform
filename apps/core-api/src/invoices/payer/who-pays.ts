import { CostBearer } from '@prisma/client';
import { orderPayerOf, type OrderPayerSource } from './order-payer.js';
import {
  PAID_BY_THIRD_PARTY,
  type LinePayerChoice,
  type loadPayerBook,
  type ThirdPartyPayerSource,
} from './third-party-payer.js';

/**
 * AUT-4641: "who pays?" is answered here (`invoices/payer`), with the source of the answer. Proposals for something
 * new: `resolveOrderPayer` (customer side) and `loadPayerBook().propose` (manufacturer, warranty insurer, goodwill).
 * The payer of something that exists: `orderPayerOf` for an order, `fixedLinePayer` for a line or task.
 */
export type FixedLinePayer = {
  customerId: string | null;
  source: OrderPayerSource | ThirdPartyPayerSource | 'INTERNAL';
  /** Set for warranty and goodwill work. */
  choice?: LinePayerChoice;
};

/** Line, then task, then order. `bearer` is the line's effective cost bearer (its own, else the task's). */
export function fixedLinePayer(input: {
  bearer: CostBearer;
  order: {
    customer_id: string | null;
    bill_to_customer_id?: string | null;
  };
  /** The payer chosen on the task. */
  taskPayerId: string | null;
  /** Needed for warranty and goodwill work only. */
  book: Pick<Awaited<ReturnType<typeof loadPayerBook>>, 'resolve'> | null;
  /** Recall and approved work: the manufacturer pays, whatever warranty runs on the car. */
  fromSettings?: boolean;
}): FixedLinePayer {
  const { bearer, order, taskPayerId, book, fromSettings } = input;
  if (bearer === CostBearer.INTERNAL) {
    return { customerId: null, source: 'INTERNAL' };
  }
  if (!PAID_BY_THIRD_PARTY.includes(bearer)) return orderPayerOf(order);
  if (!book) return { customerId: null, source: 'MISSING' };
  const choice = book.resolve(bearer, taskPayerId, fromSettings);
  return {
    customerId: choice.payerCustomerId,
    source: choice.source,
    choice,
  };
}

/** A loan car fee without a workshop order is invoiced to the customer of the booking. */
export function loanerFeePayerOf(booking: { customer_id: string }): {
  customerId: string;
  source: 'BOOKING_CUSTOMER';
} {
  return { customerId: booking.customer_id, source: 'BOOKING_CUSTOMER' };
}
