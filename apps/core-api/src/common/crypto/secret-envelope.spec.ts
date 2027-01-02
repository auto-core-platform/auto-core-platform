import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecretKek,
  secretEnvelopeContext,
} from './secret-envelope.js';

const KEK = Buffer.alloc(32, 5);
const CONTEXT = 'webhook-endpoint:tenant-a:endpoint-1';
const SECRET = 'whsec_abcdefghijklmnopqrstuvwxyz0123456789';

// Created by the pre-extraction webhook code (encryptWebhookSecret, KEK = 32 x 0x05, CONTEXT above).
const LEGACY_WEBHOOK_ENVELOPE =
  'env1:VBielDm3w68SCaLP:H7tw9F1Xk+Xt+7pC0L3dGA==:2Try9hOR1vRHg9etFyFzxoFDAIWHFYpORkyEMrzOXzA=:v/FitlXtTP6zMXCy:NHEMTEV+s9PEorpvlQtZpA==:UrrHqFiT8GnOQJ5LnYmOXuW+XymvqHy5xhtp3ciew1h0nAoDlw9F+Jqw';

describe('secret envelope', () => {
  it('stores neither plaintext nor a digest: the secret round-trips', () => {
    const envelope = encryptSecretEnvelope(SECRET, CONTEXT, KEK);

    expect(envelope.startsWith('env1:')).toBe(true);
    expect(envelope).not.toContain(SECRET);
    expect(envelope).not.toContain(SECRET.slice('whsec_'.length));
    expect(decryptSecretEnvelope(envelope, CONTEXT, KEK)).toBe(SECRET);
  });

  it('decrypts an envelope created before the extraction (regression fixture)', () => {
    expect(decryptSecretEnvelope(LEGACY_WEBHOOK_ENVELOPE, CONTEXT, KEK)).toBe(
      SECRET,
    );
  });

  it('builds the webhook AAD byte-compatibly from the caller prefix', () => {
    expect(
      secretEnvelopeContext('webhook-endpoint', 'tenant-a', 'endpoint-1'),
    ).toBe(CONTEXT);
  });

  it('uses a fresh data key and IV per encryption', () => {
    expect(encryptSecretEnvelope(SECRET, CONTEXT, KEK)).not.toBe(
      encryptSecretEnvelope(SECRET, CONTEXT, KEK),
    );
  });

  it('keeps contexts apart: neither can open the other`s envelope', () => {
    const webhook = secretEnvelopeContext('webhook', 'tenant-a', 'row-1');
    const autosign = secretEnvelopeContext(
      'autosign-connection',
      'tenant-a',
      'row-1',
    );
    const webhookEnvelope = encryptSecretEnvelope(SECRET, webhook, KEK);
    const autosignEnvelope = encryptSecretEnvelope(SECRET, autosign, KEK);

    expect(decryptSecretEnvelope(webhookEnvelope, webhook, KEK)).toBe(SECRET);
    expect(decryptSecretEnvelope(autosignEnvelope, autosign, KEK)).toBe(SECRET);
    expect(() =>
      decryptSecretEnvelope(webhookEnvelope, autosign, KEK),
    ).toThrow();
    expect(() =>
      decryptSecretEnvelope(autosignEnvelope, webhook, KEK),
    ).toThrow();
  });

  it('refuses a wrong key, another tenant or row context, and tampering', () => {
    const envelope = encryptSecretEnvelope('whsec_abc', CONTEXT, KEK);

    expect(() =>
      decryptSecretEnvelope(envelope, CONTEXT, randomBytes(32)),
    ).toThrow();
    expect(() =>
      decryptSecretEnvelope(
        envelope,
        'webhook-endpoint:tenant-b:endpoint-1',
        KEK,
      ),
    ).toThrow();
    const parts = envelope.split(':');
    parts[6] = Buffer.from('tampered').toString('base64');
    expect(() =>
      decryptSecretEnvelope(parts.join(':'), CONTEXT, KEK),
    ).toThrow();
    expect(() => decryptSecretEnvelope('v0:x', CONTEXT, KEK)).toThrow(
      'Invalid secret envelope.',
    );
  });

  describe('resolveSecretKek', () => {
    const original = process.env.SECRET_ENCRYPTION_KEY;
    afterEach(() => {
      if (original === undefined) {
        delete process.env.SECRET_ENCRYPTION_KEY;
      } else {
        process.env.SECRET_ENCRYPTION_KEY = original;
      }
    });

    it('accepts a base64 32-byte key and fails closed otherwise', () => {
      process.env.SECRET_ENCRYPTION_KEY = KEK.toString('base64');
      expect(resolveSecretKek()?.equals(KEK)).toBe(true);
      process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(16).toString('base64');
      expect(resolveSecretKek()).toBeUndefined();
      delete process.env.SECRET_ENCRYPTION_KEY;
      expect(resolveSecretKek()).toBeUndefined();
    });
  });
});
