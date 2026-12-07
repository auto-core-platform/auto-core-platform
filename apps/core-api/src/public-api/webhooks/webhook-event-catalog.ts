import { DOMAIN_EVENT_TYPES } from '../../domain-event-store/domain-event.constants.js';
import { webhookEventTypeMatches } from './webhook-delivery.policy.js';

/** Event types an endpoint can subscribe to. Anything else would never be delivered (AUT-2201). */
export const WEBHOOK_EVENT_TYPES: readonly string[] =
  Object.values(DOMAIN_EVENT_TYPES);

/** Filters that match no known event type, using the same matching as delivery. */
export function unknownWebhookEventTypes(filters: readonly string[]): string[] {
  return filters.filter(
    (filter) =>
      !WEBHOOK_EVENT_TYPES.some((type) =>
        webhookEventTypeMatches([filter], type),
      ),
  );
}
