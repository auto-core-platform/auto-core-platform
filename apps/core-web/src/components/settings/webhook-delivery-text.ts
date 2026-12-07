import type { TFunction } from 'i18next'

import type { WebhookDelivery } from '@/api/webhook-endpoints'
import { formatDateTime } from '@/lib/format'

export const WEBHOOK_MAX_ATTEMPTS = 9

/** Error text of a failed or retrying delivery: translated error kind, HTTP status, final reason. */
export function deliveryErrorText(
  delivery: Pick<WebhookDelivery, 'status' | 'lastOutcome' | 'lastStatusCode' | 'deadReason'>,
  t: TFunction<'settings'>,
): string {
  if (delivery.status === 'DELIVERED') return ''
  const parts = [
    delivery.lastOutcome && t(`webhooks.deliveries.outcome.${delivery.lastOutcome}`, { defaultValue: delivery.lastOutcome }),
    delivery.lastStatusCode && `HTTP ${delivery.lastStatusCode}`,
    delivery.deadReason && t(`webhooks.deliveries.deadReason.${delivery.deadReason}`, { defaultValue: delivery.deadReason }),
  ]
  return parts.filter(Boolean).join(' · ')
}

/** Attempt counter plus delivery time (delivered) or next attempt (open). */
export function deliveryMetaText(
  delivery: Pick<WebhookDelivery, 'status' | 'attempts' | 'deliveredAt' | 'nextAttemptAt'>,
  t: TFunction<'settings'>,
): string {
  const parts = [t('webhooks.deliveries.attempt', { count: delivery.attempts, max: WEBHOOK_MAX_ATTEMPTS })]
  if (delivery.status === 'DELIVERED' && delivery.deliveredAt) parts.push(formatDateTime(delivery.deliveredAt))
  if (delivery.status === 'PENDING') parts.push(t('webhooks.deliveries.nextAttempt', { time: formatDateTime(delivery.nextAttemptAt) }))
  return parts.join(' · ')
}
