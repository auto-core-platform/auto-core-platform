import { HttpException, HttpStatus } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import {
  SITE_CONTEXT_HEADER,
  SiteContextWriteGuard,
} from './site-context-write.guard.js';

function makeContext(options: {
  method?: string;
  originalUrl?: string;
  headers?: Record<string, string>;
  user?: Record<string, unknown>;
}): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({
        method: options.method ?? 'POST',
        originalUrl: options.originalUrl ?? '/api/customers',
        headers: options.headers ?? {},
        user: options.user ?? {
          userId: 'u-1',
          tenantId: 't-1',
          role: 'ADMIN',
          activeSiteId: 'site-b',
        },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('SiteContextWriteGuard (S32)', () => {
  const guard = new SiteContextWriteGuard();

  it('allows requests without x-acp-site-id header', () => {
    expect(guard.canActivate(makeContext({}))).toBe(true);
  });

  it('allows requests matching user.activeSiteId', () => {
    expect(
      guard.canActivate(
        makeContext({ headers: { [SITE_CONTEXT_HEADER]: 'site-b' } }),
      ),
    ).toBe(true);
  });

  it('rejects stale x-acp-site-id with 412 SITE_CONTEXT_MISMATCH', () => {
    try {
      guard.canActivate(
        makeContext({ headers: { [SITE_CONTEXT_HEADER]: 'site-a' } }),
      );
      throw new Error('Expected HttpException');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.PRECONDITION_FAILED,
      );
      expect((error as HttpException).getResponse()).toEqual({
        statusCode: 412,
        code: 'SITE_CONTEXT_MISMATCH',
        message: 'You now work at another site. Nothing was saved.',
        activeSiteId: 'site-b',
      });
    }
  });

  it('exempts /api/me/active-site, /api/me/sites, /api/me/site-setup, and /api/auth/*', () => {
    for (const url of [
      '/api/me/active-site',
      '/api/me/sites',
      '/api/me/site-setup',
      '/api/auth/switch-tenant',
    ]) {
      expect(
        guard.canActivate(
          makeContext({
            originalUrl: url,
            headers: { [SITE_CONTEXT_HEADER]: 'site-a' },
          }),
        ),
      ).toBe(true);
    }
  });
});
