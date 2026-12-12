import type { TFunction } from 'i18next'

import type { WebhookTestPingResult } from '@/api/webhook-endpoints'

export type WebhookPingEntry = { result: WebhookTestPingResult; at: string }

/** Translated result of a test ping with the partner's HTTP status and the next step. */
export function pingResultText(result: WebhookTestPingResult, t: TFunction<'settings'>): string {
  const status = result.statusCode
  const base = 'webhooks.ping.outcome'
  if (result.outcome === 'DELIVERED') return t(status ? `${base}.DELIVERED` : `${base}.DELIVERED_NOSTATUS`, { status })
  if (result.outcome === 'HTTP_ERROR' && status) {
    if (status === 401 || status === 403 || status === 404) return t(`${base}.HTTP_${status}`)
    if (status >= 500) return t(`${base}.HTTP_5XX`, { status })
  }
  return t(`${base}.${result.outcome}`, { status: status ?? '' })
}
