import { ServiceUnavailableException } from '@nestjs/common';

export type ScopeContextHmacSecrets = {
  current: string;
  previous?: string;
};

export function readScopeContextHmacSecrets(): ScopeContextHmacSecrets {
  const current = process.env.SCOPE_CONTEXT_HMAC_SECRET?.trim();
  const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET_PREVIOUS?.trim();

  if (current) {
    return { current, ...(previous ? { previous } : {}) };
  }

  throw new Error('SCOPE_CONTEXT_HMAC_SECRET is required');
}

/** Throws 503 naming the missing variable (never its value), so a local misconfiguration is obvious in the response and the log. */
export function assertScopeContextConfigured(): void {
  try {
    readScopeContextHmacSecrets();
  } catch {
    throw new ServiceUnavailableException(
      'Scope context is not configured: SCOPE_CONTEXT_HMAC_SECRET is not set.',
    );
  }
}
