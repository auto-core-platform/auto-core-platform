import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { WebhookTestPingResult } from '@/api/webhook-endpoints'
import { pingResultText } from './webhook-ping-text'

const t = ((key: string, options?: { status?: number | string }) =>
  `${key}${options?.status ? `:${options.status}` : ''}`) as unknown as TFunction<'settings'>

describe('pingResultText', () => {
  it.each<[WebhookTestPingResult['outcome'], number | null, string]>([
    ['NETWORK_ERROR', null, 'NETWORK_ERROR'],
    ['TIMEOUT', null, 'TIMEOUT'],
    ['BLOCKED_TARGET', null, 'BLOCKED_TARGET'],
    ['PAYLOAD_TOO_LARGE', null, 'PAYLOAD_TOO_LARGE'],
    ['HTTP_ERROR', 401, 'HTTP_401'],
    ['HTTP_ERROR', 403, 'HTTP_403'],
    ['HTTP_ERROR', 404, 'HTTP_404'],
    ['HTTP_ERROR', 502, 'HTTP_5XX:502'],
    ['HTTP_ERROR', 418, 'HTTP_ERROR:418'],
    ['REDIRECT_NOT_FOLLOWED', 302, 'REDIRECT_NOT_FOLLOWED:302'],
    ['DELIVERED', 204, 'DELIVERED:204'],
    ['DELIVERED', null, 'DELIVERED_NOSTATUS'],
  ])('%s with status %s uses %s', (outcome, statusCode, key) => {
    expect(pingResultText({ outcome, statusCode, delivered: outcome === 'DELIVERED' }, t)).toBe(`webhooks.ping.outcome.${key}`)
  })
})
