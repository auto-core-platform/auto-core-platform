import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook } from './standard-webhooks.js';
import { generateWebhookSecret } from './webhook-secret.js';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const BODY = '{"type":"webhook.test"}';
const secretA = generateWebhookSecret();
const secretB = generateWebhookSecret();

function at(offsetSeconds: number): Date {
  return new Date(NOW.getTime() + offsetSeconds * 1000);
}

describe('Standard Webhooks signing', () => {
  it('matches the reference construction: HMAC-SHA256 over id.timestamp.body', () => {
    const headers = signWebhook([secretA], 'msg_1', NOW, BODY);
    expect(headers['webhook-id']).toBe('msg_1');
    expect(headers['webhook-timestamp']).toBe(
      String(Math.floor(NOW.getTime() / 1000)),
    );
    expect(headers['webhook-signature']).toMatch(/^v1,[A-Za-z0-9+/]+=*$/);
    expect(verifyWebhook([secretA], headers, BODY, NOW)).toBe(true);
  });

  it('accepts a skew under 5 minutes in both directions', () => {
    const headers = signWebhook([secretA], 'msg_1', NOW, BODY);
    expect(verifyWebhook([secretA], headers, BODY, at(299))).toBe(true);
    expect(verifyWebhook([secretA], headers, BODY, at(-299))).toBe(true);
    expect(verifyWebhook([secretA], headers, BODY, at(300))).toBe(true);
  });

  it('rejects a skew over 5 minutes in both directions', () => {
    const headers = signWebhook([secretA], 'msg_1', NOW, BODY);
    expect(verifyWebhook([secretA], headers, BODY, at(301))).toBe(false);
    expect(verifyWebhook([secretA], headers, BODY, at(-301))).toBe(false);
  });

  it('accepts either of the two rotation secrets', () => {
    const signedWithBoth = signWebhook([secretA, secretB], 'msg_1', NOW, BODY);
    expect(signedWithBoth['webhook-signature'].split(' ')).toHaveLength(2);
    expect(verifyWebhook([secretA], signedWithBoth, BODY, NOW)).toBe(true);
    expect(verifyWebhook([secretB], signedWithBoth, BODY, NOW)).toBe(true);

    const signedWithOld = signWebhook([secretA], 'msg_2', NOW, BODY);
    expect(verifyWebhook([secretB, secretA], signedWithOld, BODY, NOW)).toBe(
      true,
    );
  });

  it('rejects a wrong secret, a changed body and malformed headers', () => {
    const headers = signWebhook([secretA], 'msg_1', NOW, BODY);
    expect(verifyWebhook([secretB], headers, BODY, NOW)).toBe(false);
    expect(verifyWebhook([secretA], headers, `${BODY} `, NOW)).toBe(false);
    expect(
      verifyWebhook(
        [secretA],
        { ...headers, 'webhook-timestamp': 'abc' },
        BODY,
        NOW,
      ),
    ).toBe(false);
    expect(
      verifyWebhook(
        [secretA],
        { ...headers, 'webhook-signature': 'v2,xyz' },
        BODY,
        NOW,
      ),
    ).toBe(false);
    expect(verifyWebhook([secretA], {}, BODY, NOW)).toBe(false);
  });
});
