import { createHmac, timingSafeEqual } from 'node:crypto';
import { WEBHOOK_SECRET_PREFIX } from './webhook-secret-envelope.js';

/** Standard Webhooks replay window: timestamps further than 5 minutes from "now" are rejected. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

const SIGNATURE_VERSION = 'v1';

export type WebhookSignatureHeaders = {
  'webhook-id': string;
  'webhook-timestamp': string;
  'webhook-signature': string;
};

function keyOf(secret: string): Buffer {
  const encoded = secret.startsWith(WEBHOOK_SECRET_PREFIX)
    ? secret.slice(WEBHOOK_SECRET_PREFIX.length)
    : secret;
  return Buffer.from(encoded, 'base64');
}

function signatureOf(
  secret: string,
  id: string,
  timestamp: string,
  body: string,
): string {
  return createHmac('sha256', keyOf(secret))
    .update(`${id}.${timestamp}.${body}`, 'utf8')
    .digest('base64');
}

/**
 * Signs with every given secret (two during rotation). The header carries one `v1,<signature>` entry per
 * secret, space separated, so a receiver holding either secret verifies it.
 */
export function signWebhook(
  secrets: readonly string[],
  id: string,
  now: Date,
  body: string,
): WebhookSignatureHeaders {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': secrets
      .map(
        (secret) =>
          `${SIGNATURE_VERSION},${signatureOf(secret, id, timestamp, body)}`,
      )
      .join(' '),
  };
}

/** Accepts when the timestamp is inside the tolerance and any header signature matches any given secret. */
export function verifyWebhook(
  secrets: readonly string[],
  headers: Partial<WebhookSignatureHeaders>,
  body: string,
  now: Date,
): boolean {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const header = headers['webhook-signature'];
  if (!id || !timestamp || !header || !/^\d+$/.test(timestamp)) {
    return false;
  }
  const skew = Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp));
  if (skew > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const received = header
    .split(' ')
    .map((entry) => entry.split(','))
    .filter(([version, value]) => version === SIGNATURE_VERSION && value)
    .map(([, value]) => Buffer.from(value, 'base64'));

  return secrets.some((secret) => {
    const expected = Buffer.from(
      signatureOf(secret, id, timestamp, body),
      'base64',
    );
    return received.some(
      (candidate) =>
        candidate.length === expected.length &&
        timingSafeEqual(candidate, expected),
    );
  });
}
