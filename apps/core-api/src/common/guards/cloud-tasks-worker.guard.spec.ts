import {
  ExecutionContext,
  InternalServerErrorException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { CloudTasksWorkerGuard } from './cloud-tasks-worker.guard.js';

describe('CloudTasksWorkerGuard', () => {
  let guard: CloudTasksWorkerGuard;

  beforeEach(() => {
    guard = new CloudTasksWorkerGuard();
    process.env.CLOUD_TASKS_WORKER_SECRET = 'valid-secret';
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.CLOUD_TASKS_WORKER_SECRET;
    jest.restoreAllMocks();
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
