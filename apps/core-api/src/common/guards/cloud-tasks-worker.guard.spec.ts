import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import {
  ExecutionContext,
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { CloudTasksWorkerGuard } from './cloud-tasks-worker.guard.js';

describe('CloudTasksWorkerGuard', () => {
  let guard: CloudTasksWorkerGuard;

  beforeEach(() => {
    guard = new CloudTasksWorkerGuard();
    process.env.CLOUD_TASKS_WORKER_SECRET = 'valid-secret';
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.CLOUD_TASKS_WORKER_SECRET;
    vi.restoreAllMocks();
  });

  const createMockContext = (
    headers: Record<string, any>,
    ip: string = '127.0.0.1',
    originalUrl: string = '/path',
  ) => {
    const mockRequest = { headers, ip, originalUrl };
    return {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
      }),
    } as unknown as ExecutionContext;
  };

  it('should throw InternalServerErrorException if env secret is missing', async () => {
    delete process.env.CLOUD_TASKS_WORKER_SECRET;
    const context = createMockContext({
      'x-cloud-tasks-secret': 'valid-secret',
    });
    await expect(guard.canActivate(context)).rejects.toThrow(
      InternalServerErrorException,
    );
  });

  it('should return true if valid secret is provided as string', async () => {
    const context = createMockContext({
      'x-cloud-tasks-secret': 'valid-secret',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('should return true if valid secret is provided as first element of an array', async () => {
    const context = createMockContext({
      'x-cloud-tasks-secret': ['valid-secret', 'another-secret'],
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('should honor rotated CLOUD_TASKS_WORKER_SECRET without stale cache (S17)', async () => {
    await expect(
      guard.canActivate(
        createMockContext({ 'x-cloud-tasks-secret': 'valid-secret' }),
      ),
    ).resolves.toBe(true);

    process.env.CLOUD_TASKS_WORKER_SECRET = 'rotated-secret';

    await expect(
      guard.canActivate(
        createMockContext({ 'x-cloud-tasks-secret': 'valid-secret' }),
      ),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      guard.canActivate(
        createMockContext({ 'x-cloud-tasks-secret': 'rotated-secret' }),
      ),
    ).resolves.toBe(true);
  });

  it('should reject missing OIDC bearer token when CLOUD_TASKS_OIDC_ENFORCED=true (S17)', async () => {
    process.env.CLOUD_TASKS_OIDC_ENFORCED = 'true';
    process.env.CLOUD_TASKS_INVOKER_SA =
      'invoker@example.iam.gserviceaccount.com';
    process.env.CLOUD_TASKS_TARGET_BASE_URL = 'https://worker.example.com/api';
    try {
      await expect(
        guard.canActivate(
          createMockContext({ 'x-cloud-tasks-secret': 'valid-secret' }),
        ),
      ).rejects.toThrow(UnauthorizedException);
    } finally {
      delete process.env.CLOUD_TASKS_OIDC_ENFORCED;
      delete process.env.CLOUD_TASKS_INVOKER_SA;
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    }
  });

  describe('OIDC token in production (S17)', () => {
    const INVOKER = 'invoker@example.iam.gserviceaccount.com';
    const OIDC_ENV = {
      NODE_ENV: 'production',
      CLOUD_TASKS_INVOKER_SA: INVOKER,
      CLOUD_TASKS_OIDC_AUDIENCE: 'https://worker.example.com',
    };
    const before = { ...process.env };
    let verifyIdToken: MockInstance;

    beforeEach(() => {
      Object.assign(process.env, OIDC_ENV);
      delete process.env.CLOUD_TASKS_OIDC_ENFORCED;
      verifyIdToken = vi.spyOn(OAuth2Client.prototype, 'verifyIdToken');
    });

    afterEach(() => {
      for (const key of [
        ...Object.keys(OIDC_ENV),
        'CLOUD_TASKS_OIDC_ENFORCED',
      ]) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    });

    const call = (authorization?: string) =>
      guard.canActivate(
        createMockContext({
          'x-cloud-tasks-secret': 'valid-secret',
          ...(authorization ? { authorization } : {}),
        }),
      );
    const tokenOf = (payload: object) =>
      verifyIdToken.mockResolvedValue({ getPayload: () => payload });

    it('is required without a switch as soon as the invoker account is set', async () => {
      await expect(call()).rejects.toThrow(UnauthorizedException);

      delete process.env.CLOUD_TASKS_INVOKER_SA;
      await expect(call()).resolves.toBe(true);
    });

    it('admits a verified token of the invoker for the expected audience', async () => {
      tokenOf({ email: INVOKER, email_verified: true });

      await expect(call('Bearer good')).resolves.toBe(true);
      expect(verifyIdToken).toHaveBeenCalledWith({
        idToken: 'good',
        audience: OIDC_ENV.CLOUD_TASKS_OIDC_AUDIENCE,
      });
    });

    it.each([
      ['another account', { email: 'other@example.com', email_verified: true }],
      ['an unverified address', { email: INVOKER, email_verified: false }],
    ])('refuses a token of %s', async (_case, payload) => {
      tokenOf(payload);

      await expect(call('Bearer other')).rejects.toThrow(ForbiddenException);
    });

    it('refuses a token for another audience and a broken token', async () => {
      verifyIdToken.mockRejectedValueOnce(
        new Error('Wrong recipient, payload audience != requiredAudience'),
      );
      await expect(call('Bearer foreign')).rejects.toThrow(ForbiddenException);

      verifyIdToken.mockRejectedValueOnce(new Error('Token used too late'));
      await expect(call('Bearer old')).rejects.toThrow(UnauthorizedException);
    });
  });

  it('should throw UnauthorizedException and log warning if secret is invalid', async () => {
    const context = createMockContext(
      { 'x-cloud-tasks-secret': 'invalid-secret' },
      '192.168.1.1',
      '/test',
    );
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      'Invalid Cloud Tasks worker secret attempt from IP: 192.168.1.1 for route: /test',
    );
  });

  it('should throw UnauthorizedException if header is completely missing', async () => {
    const context = createMockContext({});
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(Logger.prototype.warn).toHaveBeenCalled();
  });
});
