import { createHmac } from 'node:crypto';

export type ScopeContextHmacSecrets = {
  current: string;
  previous?: string;
};

export function readScopeContextHmacSecrets(): ScopeContextHmacSecrets {
  const current =
    process.env.SCOPE_CONTEXT_HMAC_SECRET?.trim() || deriveTestModeSecret();
  const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET_PREVIOUS?.trim();

  if (current) {
    return { current, ...(previous ? { previous } : {}) };
  }

  throw new Error('SCOPE_CONTEXT_HMAC_SECRET is required');
}

/**
 * Local test-JWT mode (NODE_ENV=test + TEST_JWT_SECRET) needs no extra secret:
 * derive one from TEST_JWT_SECRET. Never used outside NODE_ENV=test.
 */
function deriveTestModeSecret(): string | undefined {
  if (process.env.NODE_ENV !== 'test') {
    return undefined;
  }
  const testJwtSecret = process.env.TEST_JWT_SECRET?.trim();
  if (!testJwtSecret) {
    return undefined;
  }
  return createHmac('sha256', testJwtSecret)
    .update('scope-context-hmac-secret')
    .digest('hex');
}
