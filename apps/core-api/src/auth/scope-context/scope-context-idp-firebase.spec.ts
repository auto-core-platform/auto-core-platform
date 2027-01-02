import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

const verifyIdToken = vi.fn<() => Promise<unknown>>();
const revokeRefreshTokens = vi.fn<(sub: string) => Promise<void>>();

const getFirebaseAdminAuth = vi.fn(() => ({
  verifyIdToken,
  revokeRefreshTokens,
}));

vi.doMock('../firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => getFirebaseAdminAuth(),
}));

const {
  FirebaseScopeContextIdpAdapter,
  TestScopeContextIdpAdapter,
  selectScopeContextIdpAdapter,
} = await import('./scope-context-idp.port.js');

describe('FirebaseScopeContextIdpAdapter (AUT-937)', () => {
  beforeEach(() => {
    verifyIdToken.mockReset();
    getFirebaseAdminAuth.mockClear();
  });

  it('maps revoked tokens to 401 without provider details', async () => {
    verifyIdToken.mockRejectedValue({ code: 'auth/id-token-revoked' });
    const adapter = new FirebaseScopeContextIdpAdapter();
    await expect(adapter.verifyIdTokenWithRevocation('token')).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      adapter.verifyIdTokenWithRevocation('token'),
    ).rejects.toMatchObject({
      response: { message: 'Invalid or revoked token.' },
    });
  });

  it('rejects tokens without auth_time', async () => {
    verifyIdToken.mockResolvedValue({
      uid: 'firebase-uid',
      auth_time: undefined,
    });
    const adapter = new FirebaseScopeContextIdpAdapter();
    await expect(adapter.verifyIdTokenWithRevocation('token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('maps transport failures to 503 without provider details', async () => {
    verifyIdToken.mockRejectedValue(new Error('ETIMEDOUT'));
    const adapter = new FirebaseScopeContextIdpAdapter();
    await expect(adapter.verifyIdTokenWithRevocation('token')).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(
      adapter.verifyIdTokenWithRevocation('token'),
    ).rejects.toMatchObject({
      response: { message: 'Identity provider is unavailable.' },
    });
  });
});

const TEST_SECRET = 'aut-1234-test-jwt-secret-0123456789abcdef';

function localTestFixtureToken(): string {
  const now = Math.floor(Date.now() / 1000);
  return new JwtService().sign(
    {
      sub: 'local-user',
      email: 'local@example.com',
      iss: 'local-test-fixture',
      emailVerified: true,
      auth_time: now,
    },
    { secret: TEST_SECRET },
  );
}

describe('selectScopeContextIdpAdapter (AUT-1234)', () => {
  const originalSecret = process.env.TEST_JWT_SECRET;

  beforeEach(() => {
    process.env.TEST_JWT_SECRET = TEST_SECRET;
    verifyIdToken.mockReset();
    revokeRefreshTokens.mockReset();
    getFirebaseAdminAuth.mockClear();
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.TEST_JWT_SECRET;
    else process.env.TEST_JWT_SECRET = originalSecret;
  });

  it('never selects the test adapter in production, even for a local-test-fixture token', async () => {
    verifyIdToken.mockRejectedValue({ code: 'auth/argument-error' });
    const adapter = selectScopeContextIdpAdapter(
      'production',
      new JwtService(),
    );

    expect(adapter).toBeInstanceOf(FirebaseScopeContextIdpAdapter);
    await expect(
      adapter.verifyIdTokenWithRevocation(localTestFixtureToken()),
    ).rejects.toThrow(UnauthorizedException);
    expect(verifyIdToken).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, 'development', 'staging'])(
    'uses Firebase for NODE_ENV=%s',
    (nodeEnv) => {
      expect(
        selectScopeContextIdpAdapter(nodeEnv, new JwtService()),
      ).toBeInstanceOf(FirebaseScopeContextIdpAdapter);
    },
  );

  it('verifies local-test-fixture tokens without Firebase when NODE_ENV=test', async () => {
    const adapter = selectScopeContextIdpAdapter('test', new JwtService());

    expect(adapter).toBeInstanceOf(TestScopeContextIdpAdapter);
    await expect(
      adapter.verifyIdTokenWithRevocation(localTestFixtureToken()),
    ).resolves.toMatchObject({ sub: 'local-user' });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('revokes refresh tokens at Firebase in production (AUT-1269)', async () => {
    revokeRefreshTokens.mockResolvedValue(undefined);
    const adapter = selectScopeContextIdpAdapter(
      'production',
      new JwtService(),
    );

    await adapter.revokeRefreshTokens('local-user');

    expect(revokeRefreshTokens).toHaveBeenCalledWith('local-user');
  });

  it('maps a Firebase revoke failure to 503 in production (AUT-1269)', async () => {
    revokeRefreshTokens.mockRejectedValue(new Error('ETIMEDOUT'));
    const adapter = selectScopeContextIdpAdapter(
      'production',
      new JwtService(),
    );

    await expect(adapter.revokeRefreshTokens('local-user')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('skips Firebase on revoke when NODE_ENV=test with a test JWT secret (AUT-1269)', async () => {
    const adapter = selectScopeContextIdpAdapter('test', new JwtService());

    await expect(adapter.revokeRefreshTokens('local-user')).resolves.toBe(
      undefined,
    );
    expect(revokeRefreshTokens).not.toHaveBeenCalled();
    expect(getFirebaseAdminAuth).not.toHaveBeenCalled();
  });
});
