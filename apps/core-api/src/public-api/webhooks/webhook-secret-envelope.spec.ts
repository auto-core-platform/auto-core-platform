import { randomBytes } from 'node:crypto';
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  generateWebhookSecret,
  resolveWebhookKek,
} from './webhook-secret-envelope.js';

const KEK = Buffer.alloc(32, 5);
const CONTEXT = 'webhook-endpoint:tenant-a:endpoint-1';

describe('webhook secret envelope', () => {
  it('stores neither plaintext nor a digest: the secret round-trips for signing', () => {
    const secret = generateWebhookSecret();
    const envelope = encryptWebhookSecret(secret, CONTEXT, KEK);

    expect(envelope.startsWith('env1:')).toBe(true);
    expect(envelope).not.toContain(secret);
    expect(envelope).not.toContain(secret.slice('whsec_'.length));
    expect(decryptWebhookSecret(envelope, CONTEXT, KEK)).toBe(secret);
  });

  it('uses a fresh data key and IV per encryption', () => {
    const secret = generateWebhookSecret();
    expect(encryptWebhookSecret(secret, CONTEXT, KEK)).not.toBe(
      encryptWebhookSecret(secret, CONTEXT, KEK),
    );
  });

  it('refuses a wrong key, another tenant or endpoint context, and tampering', () => {
    const envelope = encryptWebhookSecret('whsec_abc', CONTEXT, KEK);

    expect(() =>
      decryptWebhookSecret(envelope, CONTEXT, randomBytes(32)),
    ).toThrow();
    expect(() =>
      decryptWebhookSecret(
        envelope,
        'webhook-endpoint:tenant-b:endpoint-1',
        KEK,
      ),
    ).toThrow();
    const parts = envelope.split(':');
    parts[6] = Buffer.from('tampered').toString('base64');
    expect(() => decryptWebhookSecret(parts.join(':'), CONTEXT, KEK)).toThrow();
    expect(() => decryptWebhookSecret('v0:x', CONTEXT, KEK)).toThrow(
      'Invalid webhook secret envelope.',
    );
  });

  describe('resolveWebhookKek', () => {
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
      expect(resolveWebhookKek()?.equals(KEK)).toBe(true);
      process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(16).toString('base64');
      expect(resolveWebhookKek()).toBeUndefined();
      delete process.env.SECRET_ENCRYPTION_KEY;
      expect(resolveWebhookKek()).toBeUndefined();
    });
  });
});
