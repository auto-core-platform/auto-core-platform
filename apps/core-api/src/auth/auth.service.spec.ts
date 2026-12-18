import {
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { jest } from '@jest/globals';
import type { AuthSessionService } from './auth-session.service.js';
import type { SessionLineageGate } from './scope-context/session-lineage-gate.service.js';

const getFirebaseAdminAuth = jest.fn();

jest.unstable_mockModule('./firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => getFirebaseAdminAuth(),
}));

const { AuthService } = await import('./auth.service.js');

describe('AuthService Firebase verification', () => {
  const authSessionService = {
    resolveTenantUser: jest.fn<AuthSessionService['resolveTenantUser']>(),
    resolvePlatformAdmin: jest.fn<AuthSessionService['resolvePlatformAdmin']>(),
    noTenantSessionError: jest.fn<AuthSessionService['noTenantSessionError']>(),
  };

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.FIREBASE_PROJECT_ID = 'auto-core-platform';
    getFirebaseAdminAuth.mockReset();
    lineageGate.assertNotEnded.mockReset();
    authSessionService.resolveTenantUser.mockReset();
    authSessionService.resolvePlatformAdmin.mockReset();
    authSessionService.resolvePlatformAdmin.mockResolvedValue(null);
    authSessionService.noTenantSessionError.mockReset();
    authSessionService.noTenantSessionError.mockResolvedValue(
      new UnauthorizedException(
        'No tenant membership found for authenticated user.',
      ),
    );
  });

  afterEach(() => {
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.NODE_ENV;
  });

  const lineageGate = {
    assertNotEnded: jest.fn<SessionLineageGate['assertNotEnded']>(),
  };

  function createAuthService() {
    return new AuthService(
      authSessionService as never,
      new JwtService(),
      lineageGate as never,
    );
  }

  it('rejects a token whose sign-in lineage was ended (AUT-2746)', async () => {
    process.env.NODE_ENV = 'test';
    const authService = createAuthService();
    authSessionService.resolveTenantUser.mockResolvedValue({
      userId: 'uid-1',
      email: 'a@b.at',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });
    lineageGate.assertNotEnded.mockRejectedValue(
      new UnauthorizedException('Session lineage has ended.'),
    );
    const token = authService.createTestToken({
      sub: 'uid-1',
      email: 'a@b.at',
      auth_time: 1_700_000_000,
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).rejects.toThrow('Session lineage has ended.');
    expect(lineageGate.assertNotEnded).toHaveBeenCalledWith(
      'tenant-a',
      'uid-1',
      1_700_000_000,
    );
  });

  it('resolves membership from the database for verified Firebase tokens', async () => {
    const firebaseAuth = {
      verifyIdToken: jest
        .fn<(token: string) => Promise<object>>()
        .mockResolvedValue({
          uid: 'firebase-user-id',
          email: 'testauto@auto.core.at',
          email_verified: true,
        }),
    };

    getFirebaseAdminAuth.mockReturnValue(firebaseAuth);

    authSessionService.resolveTenantUser.mockResolvedValue({
      userId: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });

    const authService = createAuthService();

    await expect(
      authService.authenticateBearerToken('Bearer verified-token'),
    ).resolves.toEqual({
      userId: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });

    expect(getFirebaseAdminAuth).toHaveBeenCalledTimes(1);
    expect(firebaseAuth.verifyIdToken).toHaveBeenCalledWith('verified-token');
    expect(authSessionService.resolveTenantUser).toHaveBeenCalledWith({
      sub: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      emailVerified: true,
      tenantId: undefined,
      role: undefined,
      platformRole: undefined,
      iss: undefined,
    });
  });

  it('marks emailVerified as false when Firebase token has email_verified false or missing', async () => {
    const firebaseAuth = {
      verifyIdToken: jest
        .fn<(token: string) => Promise<object>>()
        .mockResolvedValue({
          uid: 'unverified-user-id',
          email: 'unverified@auto.core.at',
          email_verified: false,
        }),
    };

    getFirebaseAdminAuth.mockReturnValue(firebaseAuth);

    authSessionService.resolveTenantUser.mockResolvedValue(null);

    const authService = createAuthService();

    await expect(
      authService.authenticateBearerToken('Bearer unverified-token'),
    ).rejects.toThrow();

    expect(authSessionService.resolveTenantUser).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: 'unverified-user-id',
        email: 'unverified@auto.core.at',
        emailVerified: false,
      }),
    );
  });

  it('keeps distinct auth_time values when fixtures specify different sign-ins', async () => {
    const authService = createAuthService();
    const first = authService.createTestToken({ auth_time: 1_700_000_000 });
    const second = authService.createTestToken({ auth_time: 1_700_000_001 });

    authSessionService.resolveTenantUser.mockResolvedValue(null);

    await expect(
      authService.authenticateBearerToken(`Bearer ${first}`),
    ).rejects.toThrow();
    expect(authSessionService.resolveTenantUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ auth_time: 1_700_000_000 }),
    );

    await expect(
      authService.authenticateBearerToken(`Bearer ${second}`),
    ).rejects.toThrow();
    expect(authSessionService.resolveTenantUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ auth_time: 1_700_000_001 }),
    );
  });

  it('preserves auth_time from test JWT fixtures', async () => {
    const authService = createAuthService();
    const authTime = 1_699_000_000;
    const token = authService.createTestToken({ auth_time: authTime });

    authSessionService.resolveTenantUser.mockImplementation(async (claims) => {
      expect(claims.auth_time).toBe(authTime);
      return null;
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).rejects.toThrow();
  });

  it('defaults emailVerified to true in createTestToken and allows override', async () => {
    const authService = createAuthService();
    const defaultToken = authService.createTestToken();
    const unverifiedToken = authService.createTestToken({
      emailVerified: false,
    });

    authSessionService.resolveTenantUser.mockResolvedValue(null);

    await expect(
      authService.authenticateBearerToken(`Bearer ${defaultToken}`),
    ).rejects.toThrow();
    expect(authSessionService.resolveTenantUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ emailVerified: true }),
    );

    await expect(
      authService.authenticateBearerToken(`Bearer ${unverifiedToken}`),
    ).rejects.toThrow();
    expect(authSessionService.resolveTenantUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ emailVerified: false }),
    );
  });

  it('rejects a valid token with tenantId and role claims when membership is missing', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue(null);

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'firebase-user-id',
      email: 'missing-member@auto.core.at',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(authSessionService.resolveTenantUser).toHaveBeenCalled();
  });

  it('rejects with the error from noTenantSessionError (TENANT_INACTIVE) when no tenant session exists', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue(null);
    authSessionService.noTenantSessionError.mockResolvedValue(
      new UnauthorizedException({ statusCode: 401, code: 'TENANT_INACTIVE' }),
    );

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'firebase-user-id',
      email: 'member@auto.core.at',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_INACTIVE' },
    });
  });

  it('rejects a deactivated membership even when stale tenantId and role claims remain', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue(null);

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'firebase-user-id',
      email: 'deactivated@auto.core.at',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('authorizes tenant and role from Postgres, ignoring stale token claims', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue({
      userId: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      tenantId: 'tenant-db',
      role: 'ADMIN',
    });

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      tenantId: 'tenant-stale',
      role: 'SALES',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`),
    ).resolves.toEqual({
      userId: 'firebase-user-id',
      email: 'testauto@auto.core.at',
      tenantId: 'tenant-db',
      role: 'ADMIN',
    });
  });

  it('rejects platform-admin access when only a platformRole claim is present', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue(null);
    authSessionService.resolvePlatformAdmin.mockResolvedValue(null);

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'platform-user-id',
      email: 'platform@auto.core.at',
      tenantId: undefined,
      role: undefined,
      platformRole: 'SUPER_ADMIN',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`, {
        allowPlatformAdmin: true,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(authSessionService.resolvePlatformAdmin).toHaveBeenCalled();
  });

  it('accepts platform-admin access from an active PlatformAdmin row, not the token claim', async () => {
    authSessionService.resolveTenantUser.mockResolvedValue(null);
    authSessionService.resolvePlatformAdmin.mockResolvedValue({
      userId: 'platform-user-id',
      email: 'platform@auto.core.at',
      platformRole: 'SUPER_ADMIN',
    });

    const authService = createAuthService();
    const token = authService.createTestToken({
      sub: 'platform-user-id',
      email: 'claims-email@auto.core.at',
      tenantId: undefined,
      role: undefined,
      platformRole: 'SUPER_ADMIN',
    });

    await expect(
      authService.authenticateBearerToken(`Bearer ${token}`, {
        allowPlatformAdmin: true,
      }),
    ).resolves.toEqual({
      userId: 'platform-user-id',
      email: 'platform@auto.core.at',
      platformRole: 'SUPER_ADMIN',
    });
  });

  describe('Firebase verification failures', () => {
    const SDK_TEXT = 'sdk-internal-detail project=secret-project';

    function mockVerifyRejects(error: unknown) {
      getFirebaseAdminAuth.mockReturnValue({
        verifyIdToken: jest
          .fn<(token: string) => Promise<object>>()
          .mockRejectedValue(error),
      });
    }

    async function authenticate() {
      return createAuthService()
        .authenticateBearerToken('Bearer firebase-token')
        .then(
          () => {
            throw new Error('expected rejection');
          },
          (error: unknown) => error,
        );
    }

    it.each(['auth/id-token-expired', 'auth/argument-error'])(
      'maps %s to 401 with a fixed message and no SDK text',
      async (code) => {
        mockVerifyRejects(Object.assign(new Error(SDK_TEXT), { code }));

        const error = await authenticate();

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect((error as UnauthorizedException).message).toBe(
          'Invalid or revoked token.',
        );
        expect(
          JSON.stringify((error as UnauthorizedException).getResponse()),
        ).not.toContain('sdk-internal-detail');
      },
    );

    it('maps a code-less verifyIdToken error to 503 without SDK text and logs it', async () => {
      const logSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      mockVerifyRejects(new Error('ETIMEDOUT'));

      const error = await authenticate();

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).message).toBe(
        'Identity provider is unavailable.',
      );
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('ETIMEDOUT'));
      expect(logSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('firebase-token'),
      );
      logSpy.mockRestore();
    });

    it('maps a getFirebaseAdminAuth failure to 503 without leaking its message', async () => {
      const logSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      getFirebaseAdminAuth.mockImplementation(() => {
        throw new SyntaxError('Unexpected token in GCP_CREDENTIALS {"priv');
      });

      const error = await authenticate();

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        JSON.stringify((error as ServiceUnavailableException).getResponse()),
      ).not.toContain('GCP_CREDENTIALS');
      logSpy.mockRestore();
    });

    it.each([
      ['sub', { email: 'a@b.at' }],
      ['email', { uid: 'uid-1' }],
    ])(
      'still returns 401 when the decoded token lacks %s',
      async (_name, decoded) => {
        getFirebaseAdminAuth.mockReturnValue({
          verifyIdToken: jest
            .fn<(token: string) => Promise<object>>()
            .mockResolvedValue(decoded),
        });

        const error = await authenticate();

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect((error as UnauthorizedException).message).toBe(
          'Bearer token is missing one or more required claims.',
        );
      },
    );
  });
});
