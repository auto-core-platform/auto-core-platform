import type { WebhookEndpoint } from '@/api/webhook-endpoints'

/** Locale key segment of an event type ("a.b.v1" -> "a_b_v1"): dots would split i18n keys. */
export function eventTypeKey(type: string): string {
  return type.replace(/\./g, '_')
}

/** Adds or removes one event type; an empty selection means "all events". */
export function toggleEventType(selected: readonly string[], type: string): string[] {
  return selected.includes(type) ? selected.filter((entry) => entry !== type) : [...selected, type]
}

export type WebhookState = 'enabled' | 'disabled' | 'revoked'

export function webhookState(endpoint: Pick<WebhookEndpoint, 'status' | 'enabled'>): WebhookState {
  if (endpoint.status === 'REVOKED') return 'revoked'
  return endpoint.enabled ? 'enabled' : 'disabled'
}
