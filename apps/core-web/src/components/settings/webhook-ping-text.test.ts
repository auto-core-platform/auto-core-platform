import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { WebhookTestPingResult } from '@/api/webhook-endpoints'
import { pingResultText } from './webhook-ping-text'

const t = ((key: string, options?: { status?: number | string }) =>
  `${key}${options?.status ? `:${options.status}` : ''}`) as unknown as TFunction<'settings'>
const ping = (outcome: WebhookTestPingResult['outcome'], statusCode: number | null): WebhookTestPingResult => ({
  outcome,
  statusCode,
  delivered: outcome === 'DELIVERED',
})

describe('pingResultText', () => {
  it('uses a dedicated text for network errors', () => {
    expect(pingResultText(ping('NETWORK_ERROR', null), t)).toBe('webhooks.ping.outcome.NETWORK_ERROR')
  })
  it('maps 401, 403, 404 and 5xx to specific next steps', () => {
    expect(pingResultText(ping('HTTP_ERROR', 401), t)).toBe('webhooks.ping.outcome.HTTP_401')
    expect(pingResultText(ping('HTTP_ERROR', 403), t)).toBe('webhooks.ping.outcome.HTTP_403')
    expect(pingResultText(ping('HTTP_ERROR', 404), t)).toBe('webhooks.ping.outcome.HTTP_404')
    expect(pingResultText(ping('HTTP_ERROR', 502), t)).toBe('webhooks.ping.outcome.HTTP_5XX:502')
  })
  it('shows the status for other HTTP errors, redirects and deliveries', () => {
    expect(pingResultText(ping('HTTP_ERROR', 418), t)).toBe('webhooks.ping.outcome.HTTP_ERROR:418')
    expect(pingResultText(ping('REDIRECT_NOT_FOLLOWED', 302), t)).toBe('webhooks.ping.outcome.REDIRECT_NOT_FOLLOWED:302')
    expect(pingResultText(ping('DELIVERED', 204), t)).toBe('webhooks.ping.outcome.DELIVERED:204')
    expect(pingResultText(ping('DELIVERED', null), t)).toBe('webhooks.ping.outcome.DELIVERED_NOSTATUS')
  })
})
