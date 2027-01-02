import { describe, expect, it } from 'vitest';
import {
  decideWebhookAttempt,
  disableReasonOnDeadLetter,
  nextAttemptAt,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_MS,
  WEBHOOK_RETRY_WINDOW_MS,
  webhookEventTypeMatches,
} from './webhook-delivery.policy.js';

const http = (statusCode: number) => ({
  outcome: 'HTTP_ERROR' as const,
  statusCode,
});

describe('decideWebhookAttempt', () => {
  it('spends 9 attempts (1 plus 8 retries) within 24 hours', () => {
    const total = WEBHOOK_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);

    expect(WEBHOOK_MAX_ATTEMPTS).toBe(9);
    expect(total).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(total).toBeGreaterThan(20 * 60 * 60 * 1000);
  });

  it('delivers on a 2xx', () => {
    expect(
      decideWebhookAttempt({ outcome: 'DELIVERED', statusCode: 204 }, 1),
    ).toEqual({ kind: 'DELIVERED' });
  });

  it.each([500, 502, 503, 429, 408])('retries a %i', (status) => {
    expect(decideWebhookAttempt(http(status), 1)).toEqual({
      kind: 'RETRY',
      delayMs: WEBHOOK_RETRY_DELAYS_MS[0],
    });
  });

  it.each(['TIMEOUT', 'NETWORK_ERROR'] as const)('retries a %s', (outcome) => {
    expect(decideWebhookAttempt({ outcome, statusCode: null }, 2)).toEqual({
      kind: 'RETRY',
      delayMs: WEBHOOK_RETRY_DELAYS_MS[1],
    });
  });

  it.each([400, 401, 403, 404, 410, 422])(
    'dead-letters a %i at once',
    (status) => {
      expect(decideWebhookAttempt(http(status), 1)).toEqual({
        kind: 'DEAD',
        reason: 'PERMANENT_FAILURE',
      });
    },
  );

  it.each(['BLOCKED_TARGET', 'PAYLOAD_TOO_LARGE'] as const)(
    'dead-letters a %s at once',
    (outcome) => {
      expect(decideWebhookAttempt({ outcome, statusCode: null }, 1)).toEqual({
        kind: 'DEAD',
        reason: 'PERMANENT_FAILURE',
      });
    },
  );

  it('dead-letters a redirect, which is never followed', () => {
    expect(
      decideWebhookAttempt(
        { outcome: 'REDIRECT_NOT_FOLLOWED', statusCode: 302 },
        1,
      ),
    ).toEqual({ kind: 'DEAD', reason: 'PERMANENT_FAILURE' });
  });

  it('dead-letters once the retry budget is spent', () => {
    expect(decideWebhookAttempt(http(500), WEBHOOK_MAX_ATTEMPTS)).toEqual({
      kind: 'DEAD',
      reason: 'RETRY_BUDGET_EXHAUSTED',
    });
    expect(decideWebhookAttempt(http(500), WEBHOOK_MAX_ATTEMPTS - 1).kind).toBe(
      'RETRY',
    );
  });
});

describe('decideWebhookAttempt jitter', () => {
  it('applies the jitter factor to the delay', () => {
    expect(decideWebhookAttempt(http(500), 1, 0.1)).toEqual({
      kind: 'RETRY',
      delayMs: Math.round(WEBHOOK_RETRY_DELAYS_MS[0] * 1.1),
    });
    expect(decideWebhookAttempt(http(500), 1, -0.1)).toEqual({
      kind: 'RETRY',
      delayMs: Math.round(WEBHOOK_RETRY_DELAYS_MS[0] * 0.9),
    });
  });
});

describe('nextAttemptAt', () => {
  const first = new Date('2026-01-01T00:00:00.000Z');

  it('waits the full delay inside the window', () => {
    const now = new Date(first.getTime() + 60_000);
    expect(nextAttemptAt(now, 5 * 60_000, first)).toEqual(
      new Date(first.getTime() + 6 * 60_000),
    );
  });

  it('sends a retry that would fall past 24 h at the 24 h mark', () => {
    const now = new Date(first.getTime() + 20 * 3_600_000);
    expect(nextAttemptAt(now, 8 * 3_600_000, first)).toEqual(
      new Date(first.getTime() + WEBHOOK_RETRY_WINDOW_MS),
    );
  });

  it('never schedules in the past when the mark already passed', () => {
    const now = new Date(first.getTime() + 30 * 3_600_000);
    expect(nextAttemptAt(now, 1_000, first)).toEqual(now);
  });
});

describe('disableReasonOnDeadLetter', () => {
  it('disables at once on a 410, even after a recent success', () => {
    expect(disableReasonOnDeadLetter(410, true)).toBe('ENDPOINT_GONE');
  });

  it('keeps an endpoint with a recent success enabled', () => {
    expect(disableReasonOnDeadLetter(401, true)).toBeNull();
    expect(disableReasonOnDeadLetter(null, true)).toBeNull();
  });

  it('names auth failures apart from other failures on a quiet endpoint', () => {
    expect(disableReasonOnDeadLetter(401, false)).toBe('AUTH_FAILURES');
    expect(disableReasonOnDeadLetter(403, false)).toBe('AUTH_FAILURES');
    expect(disableReasonOnDeadLetter(404, false)).toBe('REPEATED_FAILURES');
    expect(disableReasonOnDeadLetter(null, false)).toBe('REPEATED_FAILURES');
  });
});

describe('webhookEventTypeMatches', () => {
  it('matches every event when no filter is set', () => {
    expect(webhookEventTypeMatches([], 'workshop_order.ready.v1')).toBe(true);
  });

  it('matches exact types and * wildcards', () => {
    const type = 'workshop_order.ready.v1';
    expect(webhookEventTypeMatches([type], type)).toBe(true);
    expect(webhookEventTypeMatches(['workshop_order.*'], type)).toBe(true);
    expect(webhookEventTypeMatches(['*.v1'], type)).toBe(true);
    expect(webhookEventTypeMatches(['workshop_order.scheduled.v1'], type)).toBe(
      false,
    );
    expect(webhookEventTypeMatches(['workshop_orderXready.*'], type)).toBe(
      false,
    );
  });
});
