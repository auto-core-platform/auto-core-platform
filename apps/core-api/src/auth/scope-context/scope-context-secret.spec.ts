import { describe, expect, it } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { assertScopeContextConfigured } from './scope-context-secret.js';

describe('assertScopeContextConfigured (AUT-1234)', () => {
  function withSecret(value: string | undefined, run: () => void): void {
    const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET;
    if (value === undefined) delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
    else process.env.SCOPE_CONTEXT_HMAC_SECRET = value;
    try {
      run();
    } finally {
      if (previous === undefined) delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
      else process.env.SCOPE_CONTEXT_HMAC_SECRET = previous;
    }
  }

  it.each([undefined, '', '   '])(
    'returns 503 naming SCOPE_CONTEXT_HMAC_SECRET when it is %p',
    (value) => {
      withSecret(value, () => {
        expect(() => assertScopeContextConfigured()).toThrow(
          new ServiceUnavailableException(
            'Scope context is not configured: SCOPE_CONTEXT_HMAC_SECRET is not set.',
          ),
        );
      });
    },
  );

  it('passes when SCOPE_CONTEXT_HMAC_SECRET is set', () => {
    withSecret('configured-secret', () => {
      expect(() => assertScopeContextConfigured()).not.toThrow();
    });
  });
});
