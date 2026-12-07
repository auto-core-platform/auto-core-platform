import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import { deliveryErrorText, deliveryMetaText } from './webhook-delivery-text'

const t = ((key: string, options?: { defaultValue?: string; count?: number; max?: number; time?: string }) =>
  `${key}${options?.count !== undefined ? `:${options.count}/${options.max}` : ''}`) as unknown as TFunction<'settings'>

describe('webhook delivery text', () => {
  it('joins error kind, HTTP status and dead reason for a failed delivery', () => {
    expect(
      deliveryErrorText({ status: 'DEAD', lastOutcome: 'HTTP_ERROR', lastStatusCode: 503, deadReason: 'RETRY_BUDGET_EXHAUSTED' }, t),
    ).toBe('webhooks.deliveries.outcome.HTTP_ERROR · HTTP 503 · webhooks.deliveries.deadReason.RETRY_BUDGET_EXHAUSTED')
  })

  it('shows no error text for a delivered delivery or one without outcome', () => {
    expect(deliveryErrorText({ status: 'DELIVERED', lastOutcome: 'DELIVERED', lastStatusCode: 200, deadReason: null }, t)).toBe('')
    expect(deliveryErrorText({ status: 'PENDING', lastOutcome: null, lastStatusCode: null, deadReason: null }, t)).toBe('')
  })

  it('shows the next attempt only for open deliveries', () => {
    const base = { attempts: 3, deliveredAt: null, nextAttemptAt: '2026-12-08T14:30:00.000Z' }
    expect(deliveryMetaText({ ...base, status: 'PENDING' }, t)).toContain('webhooks.deliveries.nextAttempt')
    expect(deliveryMetaText({ ...base, status: 'DEAD' }, t)).toBe('webhooks.deliveries.attempt:3/9')
  })
})
