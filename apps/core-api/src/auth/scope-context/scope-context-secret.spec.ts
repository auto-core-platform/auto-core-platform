import { readScopeContextHmacSecrets } from './scope-context-secret.js';

const KEYS = [
  'NODE_ENV',
  'TEST_JWT_SECRET',
  'SCOPE_CONTEXT_HMAC_SECRET',
  'SCOPE_CONTEXT_HMAC_SECRET_PREVIOUS',
] as const;

describe('readScopeContextHmacSecrets (AUT-1234)', () => {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

  beforeEach(() => {
    for (const key of KEYS) delete process.env[key];
  });

  afterAll(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('uses the configured secret', () => {
    process.env.NODE_ENV = 'test';
    process.env.TEST_JWT_SECRET = 'test-jwt-secret';
    process.env.SCOPE_CONTEXT_HMAC_SECRET = 'configured';
    expect(readScopeContextHmacSecrets()).toEqual({ current: 'configured' });
  });

  it('derives a stable secret from TEST_JWT_SECRET when NODE_ENV=test', () => {
    process.env.NODE_ENV = 'test';
    process.env.TEST_JWT_SECRET = 'test-jwt-secret';
    const first = readScopeContextHmacSecrets();
    expect(first.current).toMatch(/^[0-9a-f]{64}$/);
    expect(first.current).not.toBe('test-jwt-secret');
    expect(readScopeContextHmacSecrets()).toEqual(first);
  });

  it('still requires the secret in test mode without TEST_JWT_SECRET', () => {
    process.env.NODE_ENV = 'test';
    expect(() => readScopeContextHmacSecrets()).toThrow(
      'SCOPE_CONTEXT_HMAC_SECRET is required',
    );
  });

  it.each(['production', 'development', undefined])(
    'never derives a secret for NODE_ENV=%s',
    (nodeEnv) => {
      if (nodeEnv) process.env.NODE_ENV = nodeEnv;
      process.env.TEST_JWT_SECRET = 'test-jwt-secret';
      expect(() => readScopeContextHmacSecrets()).toThrow(
        'SCOPE_CONTEXT_HMAC_SECRET is required',
      );
    },
  );
});
