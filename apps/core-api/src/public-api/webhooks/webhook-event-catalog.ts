import { DOMAIN_EVENT_TYPES } from '../../domain-event-store/domain-event.constants.js';

/** Event types an endpoint can subscribe to. Anything else would never be delivered (AUT-2201). */
export const WEBHOOK_EVENT_TYPES: readonly string[] =
  Object.values(DOMAIN_EVENT_TYPES);

function filterMatchesKnownType(filter: string): boolean {
  if (!filter.includes('*')) {
    return WEBHOOK_EVENT_TYPES.includes(filter);
  }
  const pattern = new RegExp(
    `^${filter
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
  return WEBHOOK_EVENT_TYPES.some((type) => pattern.test(type));
}

/** Filters that name no known event type; wildcards must match at least one known type. */
export function unknownWebhookEventTypes(filters: readonly string[]): string[] {
  return filters.filter((filter) => !filterMatchesKnownType(filter));
}
