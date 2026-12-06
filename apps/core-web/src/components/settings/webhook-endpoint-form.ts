import type { WebhookEndpoint } from '@/api/webhook-endpoints'

/** "a, b" -> ["a", "b"]: trimmed, de-duplicated, empty entries dropped. */
export function parseEventTypes(input: string): string[] {
  return [...new Set(input.split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean))]
}

export type WebhookState = 'enabled' | 'disabled' | 'revoked'

export function webhookState(endpoint: Pick<WebhookEndpoint, 'status' | 'enabled'>): WebhookState {
  if (endpoint.status === 'REVOKED') return 'revoked'
  return endpoint.enabled ? 'enabled' : 'disabled'
}
