import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ENVELOPE_VERSION = 'env1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

/** Webhook secrets use the Standard Webhooks `whsec_` prefix followed by base64 key material. */
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

/**
 * Returns the server key-encryption key (KEK), or `undefined` when `SECRET_ENCRYPTION_KEY` is missing or
 * not a base64 32-byte key. Callers treat `undefined` as fail-closed (503).
 */
export function resolveWebhookKek(): Buffer | undefined {
  const raw = process.env.SECRET_ENCRYPTION_KEY?.trim();
  if (!raw) {
    return undefined;
  }
  const key = Buffer.from(raw, 'base64');
  return key.length === KEY_BYTES ? key : undefined;
}

/** A fresh signing secret: `whsec_` + base64 of 32 random bytes. */
export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(KEY_BYTES).toString('base64')}`;
}

function seal(
  key: Buffer,
  plaintext: Buffer,
  aad: Buffer,
): { iv: Buffer; tag: Buffer; data: Buffer } {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(
  key: Buffer,
  iv: Buffer,
  tag: Buffer,
  data: Buffer,
  aad: Buffer,
): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/**
 * Envelope encryption: a random data key (DEK) encrypts the secret, the KEK wraps the DEK. Both layers are
 * AES-256-GCM and bound to `context` (tenant and endpoint id), so a blob cannot be replayed on another row.
 * Format: `env1:<wrapIv>:<wrapTag>:<wrappedDek>:<iv>:<tag>:<ciphertext>` (base64 parts).
 */
export function encryptWebhookSecret(
  secret: string,
  context: string,
  kek: Buffer,
): string {
  const aad = Buffer.from(context, 'utf8');
  const dek = randomBytes(KEY_BYTES);
  const body = seal(dek, Buffer.from(secret, 'utf8'), aad);
  const wrap = seal(kek, dek, aad);
  return [
    ENVELOPE_VERSION,
    ...[wrap.iv, wrap.tag, wrap.data, body.iv, body.tag, body.data].map((b) =>
      b.toString('base64'),
    ),
  ].join(':');
}

/** AAD of both envelope layers: a blob copied to another tenant or endpoint no longer decrypts. */
export function webhookEnvelopeContext(
  tenantId: string,
  endpointId: string,
): string {
  return `webhook-endpoint:${tenantId}:${endpointId}`;
}

export function decryptWebhookSecret(
  envelope: string,
  context: string,
  kek: Buffer,
): string {
  const parts = envelope.split(':');
  if (parts[0] !== ENVELOPE_VERSION || parts.length !== 7) {
    throw new Error('Invalid webhook secret envelope.');
  }
  const [wrapIv, wrapTag, wrapped, iv, tag, data] = parts
    .slice(1)
    .map((part) => Buffer.from(part, 'base64'));
  const aad = Buffer.from(context, 'utf8');
  const dek = open(kek, wrapIv, wrapTag, wrapped, aad);
  return open(dek, iv, tag, data, aad).toString('utf8');
}
