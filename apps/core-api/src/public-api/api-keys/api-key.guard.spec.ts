import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  ForbiddenException,
  HttpException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthLocalePreferencesController } from '../../auth/auth-locale-preferences.controller.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequirePublicApiScope } from '../decorators/require-public-api-scope.decorator.js';
import { PUBLIC_API_SCOPES } from '../public-api-scopes.js';
import { ApiKeyAuthGuard } from './api-key.guard.js';

class SampleController {
  @RequirePublicApiScope('customers:read')
  scoped(): void {}

  @RequirePublicApiScope('appointments:write')
  writeScoped(): void {}

  unmapped(): void {}

  @Public()
  open(): void {}
}

const TOKEN = 'acp_live_3f9a2c1b-7d4e-4f2a-9b8c-1234567890ab_' + 'c'.repeat(64);
const PRINCIPAL = {
  apiKeyId: '3f9a2c1b-7d4e-4f2a-9b8c-1234567890ab',
  tenantId: 'tenant-a',
  keyPrefix: 'acp_live_3f9a2c1b',
  scopes: ['customers:read'],
  expiresAt: null,
  revokedAt: null,
  rateLimitPerMinute: 60,
  publicApiWriteEnabled: false,
};

function createContext(
  handler: keyof SampleController,
  headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` },
  target = {
    controller: SampleController as object,
    handler: SampleController.prototype[handler] as object,
    path: '/api/public/v1/customers',
  },
) {
  const response = { setHeader: vi.fn() };
  const request: Record<string, unknown> = {
    headers,
    method: 'GET',
    path: target.path,
    route: { path: target.path },
  };
  const context = {
    getHandler: () => target.handler,
    getClass: () => target.controller,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;

  return { context, request, response };
}

const INTERNAL_TARGET = {
  controller: SampleController as object,
  handler: SampleController.prototype.unmapped as object,
  path: '/api/customers',
};

describe('ApiKeyAuthGuard', () => {
  let authenticator: {
    verifyToken: Mock;
    consumeRateLimit: Mock;
    touchLastUsed: Mock;
  };
  let tenantContext: { setAuthenticatedUser: Mock };
  let audit: { record: Mock };
  let guard: ApiKeyAuthGuard;

  beforeEach(() => {
    authenticator = {
      verifyToken: vi.fn().mockResolvedValue(PRINCIPAL),
      consumeRateLimit: vi.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    tenantContext = { setAuthenticatedUser: vi.fn() };
    audit = { record: vi.fn().mockResolvedValue(undefined) };
    guard = new ApiKeyAuthGuard(
      new Reflector(),
      authenticator as never,
      tenantContext as never,
      audit as never,
    );
  });

  describe('write scopes (ADR-0042)', () => {
    it('refuses a write route with PUBLIC_API_WRITE_DISABLED when the tenant flag is off, even with the scope', async () => {
      authenticator.verifyToken.mockResolvedValue({
        ...PRINCIPAL,
        scopes: ['appointments:write'],
      });
      const { context } = createContext('writeScoped');

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'PUBLIC_API_WRITE_DISABLED',
        }),
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ httpStatus: 403, reason: 'write_disabled' }),
      );
      expect(authenticator.consumeRateLimit).not.toHaveBeenCalled();
    });

    it('refuses a write route for a read-only key when the flag is on', async () => {
      authenticator.verifyToken.mockResolvedValue({
        ...PRINCIPAL,
        publicApiWriteEnabled: true,
      });
      const { context } = createContext('writeScoped');

      await expect(guard.canActivate(context)).rejects.toThrow(
        'API key is missing the appointments:write scope.',
      );
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'missing_scope' }),
      );
    });

    it('allows a write route with the scope and the flag on', async () => {
      authenticator.verifyToken.mockResolvedValue({
        ...PRINCIPAL,
        scopes: ['appointments:write'],
        publicApiWriteEnabled: true,
      });
      const { context } = createContext('writeScoped');

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it('keeps read routes working for a key with a write scope when the flag is off', async () => {
      authenticator.verifyToken.mockResolvedValue({
        ...PRINCIPAL,
        scopes: ['customers:read', 'appointments:write'],
      });
      const { context } = createContext('scoped');

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });
  });

  it('ignores requests without a Bearer token so the session guard can decide', async () => {
    const { context } = createContext('scoped', {}, INTERNAL_TARGET);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticator.verifyToken).not.toHaveBeenCalled();
  });

  it('ignores Firebase-style bearer tokens', async () => {
    const { context } = createContext('scoped', { authorization: 'Bearer eyJhbGciOi.jwt.token' }, INTERNAL_TARGET);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticator.verifyToken).not.toHaveBeenCalled();
  });

  it('refuses a Firebase session token on /public/v1 with PUBLIC_API_KEY_REQUIRED (AUT-2421)', async () => {
    const { context } = createContext('scoped', { authorization: 'Bearer eyJhbGciOi.jwt.token' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'PUBLIC_API_KEY_REQUIRED' }),
    });
    expect(authenticator.verifyToken).not.toHaveBeenCalled();
  });

  it('refuses a session token on a scoped route whatever the URL case (AUT-2421)', async () => {
    const { context } = createContext(
      'scoped',
      { authorization: 'Bearer eyJhbGciOi.jwt.token' },
      {
        controller: SampleController,
        handler: SampleController.prototype.scoped,
        path: '/api/PUBLIC/V1/customers',
      },
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a session token on a scoped handler even when the path is not recognisable', async () => {
    const { context } = createContext(
      'scoped',
      { authorization: 'Bearer eyJhbGciOi.jwt.token' },
      {
        controller: SampleController,
        handler: SampleController.prototype.scoped,
        path: '/api/x',
      },
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets an anonymous request on /public/v1 through so the session guard answers 401', async () => {
    const { context } = createContext('scoped', {});

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticator.verifyToken).not.toHaveBeenCalled();
  });

  it('ignores API keys on @Public routes', async () => {
    const { context } = createContext('open');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticator.verifyToken).not.toHaveBeenCalled();
  });

  it('rejects an invalid key with 401 and records nothing, because the key is not attributable', async () => {
    authenticator.verifyToken.mockRejectedValue(new UnauthorizedException('Invalid API key.'));
    const { context } = createContext('scoped');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rejects a revoked key with 401 and audits the refusal', async () => {
    authenticator.verifyToken.mockResolvedValue({
      ...PRINCIPAL,
      revokedAt: new Date('2026-10-01T00:00:00.000Z'),
    });
    const { context } = createContext('scoped');

    await expect(guard.canActivate(context)).rejects.toThrow('Invalid API key.');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ httpStatus: 401, outcome: 'REFUSED', reason: 'revoked_or_expired' }),
    );
    expect(authenticator.touchLastUsed).not.toHaveBeenCalled();
  });

  it('rejects an expired key with 401', async () => {
    authenticator.verifyToken.mockResolvedValue({
      ...PRINCIPAL,
      expiresAt: new Date('2000-01-01T00:00:00.000Z'),
    });
    const { context } = createContext('scoped');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    // Checked on every request, never cached: the second request is refused as well.
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(authenticator.verifyToken).toHaveBeenCalledTimes(2);
  });

  it('rejects a key on an unmapped route with 403 (deny by default) and audits it', async () => {
    const { context } = createContext('unmapped');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ scope: null, httpStatus: 403, reason: 'unmapped_endpoint' }),
    );
    expect(authenticator.consumeRateLimit).not.toHaveBeenCalled();
  });

  it('refuses even a fully scoped key on the session-only locale preferences route', async () => {
    authenticator.verifyToken.mockResolvedValue({
      ...PRINCIPAL,
      scopes: PUBLIC_API_SCOPES,
    });
    const { context } = createContext('unmapped', undefined, {
      controller: AuthLocalePreferencesController,
      handler: AuthLocalePreferencesController.prototype.getPreferences,
      path: '/api/auth/me/preferences',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('rejects a key that lacks the route scope with 403 and audits it', async () => {
    authenticator.verifyToken.mockResolvedValue({ ...PRINCIPAL, scopes: ['stock:read'] });
    const { context } = createContext('scoped');

    await expect(guard.canActivate(context)).rejects.toThrow('customers:read');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'customers:read', httpStatus: 403, reason: 'missing_scope' }),
    );
  });

  it('returns 429 with Retry-After when the per-key budget is spent', async () => {
    authenticator.consumeRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 17 });
    const { context, response } = createContext('scoped');

    const error = await guard.canActivate(context).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '17');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ httpStatus: 429, outcome: 'REFUSED', reason: 'rate_limited' }),
    );
  });

  it('admits a valid key with the scope, marks the request as an API-key principal, and sets tenant context', async () => {
    const { context, request } = createContext('scoped');

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(authenticator.consumeRateLimit).toHaveBeenCalledWith(PRINCIPAL, expect.any(Date));
    expect(authenticator.touchLastUsed).toHaveBeenCalledWith(PRINCIPAL, expect.any(Date));
    expect(request.user).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        role: 'API_KEY',
        apiKeyId: PRINCIPAL.apiKeyId,
      }),
    );
    expect(tenantContext.setAuthenticatedUser).toHaveBeenCalledWith(request.user);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
