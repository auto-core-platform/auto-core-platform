/** Idempotency occurrence for the first automatic send when an order becomes COMPLETED. */
export function workshopOrderReadyCompletionOccurrenceId(
  orderId: string,
): string {
  return `completed:${orderId}`;
}

/** Audit row that records "customer told by phone that the car is ready" (AUT-2028). */
export const READY_PHONE_AUDIT_ENTITY = 'WorkshopOrder';
export const READY_PHONE_AUDIT_SOURCE = 'workshop-order-ready-phone';
