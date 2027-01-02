import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExecutionContext,
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';

const mockVerifyIdToken = vi.fn<
  (options: { idToken: string; audience: string }) => Promise<{
    getPayload: () => {
      email?: string;
      email_verified?: boolean;
    };
  }>
>();

vi.doMock('google-auth-library', () => ({
  OAuth2Client: vi.fn().mockImplementation(function () {
    return {
      verifyIdToken: mockVerifyIdToken,
    };
  }),
}));

const { CronInvokerOidcGuard } = await import('./cron-invoker-oidc.guard.js');

function contextWithAuth(header?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: header },
        originalUrl: '/api/internal/cron/test-job',
        ip: '127.0.0.1',
      }),
    }),
  } as ExecutionContext;
}

describe('CronInvokerOidcGuard', () => {
  const audience = 'https://core-api-PLACEHOLDER.run.app';
  const invokerEmail = 'scheduler-invoker@PLACEHOLDER.iam.gserviceaccount.com';

  beforeEach(() => {
    mockVerifyIdToken.mockReset();
    process.env.CRON_OIDC_AUDIENCE = audience;
    process.env.CRON_INVOKER_SA_EMAIL = invokerEmail;
  });

  afterEach(() => {
    delete process.env.CRON_OIDC_AUDIENCE;
    delete process.env.CRON_INVOKER_SA_EMAIL;
  });

  it('accepts a valid token', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        email: invokerEmail,
        email_verified: true,
      }),
    });
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer valid-token')),
    ).resolves.toBe(true);
    expect(mockVerifyIdToken).toHaveBeenCalledWith({
      idToken: 'valid-token',
      audience,
    });
  });

  it('rejects missing bearer token', async () => {
    const guard = new CronInvokerOidcGuard();
    await expect(guard.canActivate(contextWithAuth())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a malformed bearer header without calling verifyIdToken', async () => {
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer two parts')),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(mockVerifyIdToken).not.toHaveBeenCalled();
  });

  it('rejects wrong audience with 403', async () => {
    mockVerifyIdToken.mockRejectedValue(
      new Error('Wrong recipient, payload audience != requiredAudience'),
    );
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer bad-aud')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an unverifiable or expired token with 401', async () => {
    mockVerifyIdToken.mockRejectedValue(new Error('Token used too late'));
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer expired')),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects wrong service account with 403', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        email: 'other@example.com',
        email_verified: true,
      }),
    });
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer token')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects email_verified false with 403', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        email: invokerEmail,
        email_verified: false,
      }),
    });
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer token')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when cron OIDC env is missing', async () => {
    delete process.env.CRON_OIDC_AUDIENCE;
    const guard = new CronInvokerOidcGuard();
    await expect(
      guard.canActivate(contextWithAuth('Bearer token')),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
