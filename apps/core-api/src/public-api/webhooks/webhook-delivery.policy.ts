import type { WebhookSendResult } from './webhook-sender.service.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * ADR-0042 section 8: 1 initial attempt plus 8 retries, 9 attempts in all. The wait before retry n is
 * index n-1 (about 23.6 h in total), each with +-10 % jitter.
 */
export const WEBHOOK_RETRY_DELAYS_MS: readonly number[] = [
  10 * SECOND_MS,
  MINUTE_MS,
  5 * MINUTE_MS,
  30 * MINUTE_MS,
  2 * HOUR_MS,
  5 * HOUR_MS,
  8 * HOUR_MS,
  8 * HOUR_MS,
];
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length + 1;
export const WEBHOOK_RETRY_JITTER = 0.1;
/** A retry that would fall after this mark (counted from the first attempt) is sent at the mark. */
export const WEBHOOK_RETRY_WINDOW_MS = 24 * HOUR_MS;

/** An endpoint with no delivered event in this window is disabled when a delivery dead-letters. */
export const WEBHOOK_AUTO_DISABLE_QUIET_MS = 72 * HOUR_MS;
export const WEBHOOK_DISABLED_REASONS = [
  'AUTH_FAILURES',
  'ENDPOINT_GONE',
  'REPEATED_FAILURES',
] as const;
export type WebhookDisabledReason = (typeof WEBHOOK_DISABLED_REASONS)[number];

export const WEBHOOK_DEAD_REASONS = [
  'PERMANENT_FAILURE',
  'RETRY_BUDGET_EXHAUSTED',
] as const;
export type WebhookDeadReason = (typeof WEBHOOK_DEAD_REASONS)[number];

export type WebhookAttemptDecision =
  | { kind: 'DELIVERED' }
  | { kind: 'RETRY'; delayMs: number }
  | { kind: 'DEAD'; reason: WebhookDeadReason };

/** 4xx answers (except 429 and 408) and policy failures never succeed on a retry: they go straight to the DLQ. */
function isPermanent(result: WebhookSendResult): boolean {
  const { outcome, statusCode } = result;
  if (
    outcome === 'BLOCKED_TARGET' ||
    outcome === 'PAYLOAD_TOO_LARGE' ||
    outcome === 'REDIRECT_NOT_FOLLOWED'
  ) {
    return true;
  }
  return (
    outcome === 'HTTP_ERROR' &&
    statusCode !== null &&
    statusCode >= 400 &&
    statusCode < 500 &&
    statusCode !== 429 &&
    statusCode !== 408
  );
}

/**
 * `attemptsMade` counts the attempt that produced `result`. `jitter` is a factor in
 * [-WEBHOOK_RETRY_JITTER, +WEBHOOK_RETRY_JITTER] applied to the retry delay.
 */
export function decideWebhookAttempt(
  result: WebhookSendResult,
  attemptsMade: number,
  jitter = 0,
): WebhookAttemptDecision {
  if (result.outcome === 'DELIVERED') {
    return { kind: 'DELIVERED' };
  }
  if (isPermanent(result)) {
    return { kind: 'DEAD', reason: 'PERMANENT_FAILURE' };
  }
  const baseDelay = WEBHOOK_RETRY_DELAYS_MS[attemptsMade - 1];
  return baseDelay === undefined
    ? { kind: 'DEAD', reason: 'RETRY_BUDGET_EXHAUSTED' }
    : { kind: 'RETRY', delayMs: Math.round(baseDelay * (1 + jitter)) };
}

/** When the next attempt is due: after the delay, but never later than the 24 h mark of the first attempt. */
export function nextAttemptAt(
  now: Date,
  delayMs: number,
  firstAttemptAt: Date,
): Date {
  const mark = firstAttemptAt.getTime() + WEBHOOK_RETRY_WINDOW_MS;
  return new Date(
    Math.min(now.getTime() + delayMs, Math.max(mark, now.getTime())),
  );
}

/**
 * Called when a delivery dead-letters. 410 disables at once; otherwise only an endpoint without a delivered
 * event in the last 72 h is disabled, so one bad event does not switch off a healthy endpoint.
 */
export function disableReasonOnDeadLetter(
  statusCode: number | null,
  hadRecentSuccess: boolean,
): WebhookDisabledReason | null {
  if (statusCode === 410) {
    return 'ENDPOINT_GONE';
  }
  if (hadRecentSuccess) {
    return null;
  }
  return statusCode === 401 || statusCode === 403
    ? 'AUTH_FAILURES'
    : 'REPEATED_FAILURES';
}

/** Empty filter list means all events; `*` inside an entry matches any run of characters. */
export function webhookEventTypeMatches(
  filters: readonly string[],
  eventType: string,
): boolean {
  if (filters.length === 0) {
    return true;
  }
  return filters.some((filter) => {
    if (!filter.includes('*')) {
      return filter === eventType;
    }
    const pattern = filter
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    return new RegExp(`^${pattern}$`).test(eventType);
  });
}
