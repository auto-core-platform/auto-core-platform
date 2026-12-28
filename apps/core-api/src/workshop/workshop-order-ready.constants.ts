/** Idempotency occurrence for the first automatic send when an order becomes COMPLETED. */
export function workshopOrderReadyCompletionOccurrenceId(
  orderId: string,
): string {
  return `completed:${orderId}`;
}

/** Audit row that records "customer told by phone that the car is ready" (AUT-2028). */
export const READY_PHONE_AUDIT_ENTITY = 'WorkshopOrder';
export const READY_PHONE_AUDIT_SOURCE = 'workshop-order-ready-phone';

/** Audit row of a contact from the board that is not the "car is ready" phone call (AUT-3756). */
export const CUSTOMER_CONTACT_AUDIT_SOURCE = 'workshop-order-customer-contact';
