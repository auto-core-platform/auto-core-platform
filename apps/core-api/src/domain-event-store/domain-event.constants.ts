/** Stable event type strings for the domain event store (AUT-536). */
export const DOMAIN_EVENT_TYPES = {
  workshopOrderScheduledV1: 'workshop_order.scheduled.v1',
  workshopEstimateDecidedV1: 'workshop_estimate.decided.v1',
  workshopOrderReadyV1: 'workshop_order.ready.v1',
  workshopOrderStatusChangedV1: 'workshop_order.status_changed.v1',
  workshopOrderRescheduledV1: 'workshop_order.rescheduled.v1',
  workshopOrderCancelledV1: 'workshop_order.cancelled.v1',
  signatureRequestStatusChangedV1: 'signature_request.status_changed.v1',
  customerPrivacyDeclarationSignedV1: 'customer_privacy_declaration.signed.v1',
} as const;

export const DOMAIN_EVENT_SCHEMA_VERSION = 1;

export const DOMAIN_EVENT_CURSOR_VERSION = 1;
