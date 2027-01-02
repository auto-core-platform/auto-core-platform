import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { ExecutionContext, CallHandler, HttpException, HttpStatus } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { HttpLoggingInterceptor } from './http-logging.interceptor.js';
import { TenantContextStorage } from '../services/tenant-context.storage.js';

describe('HttpLoggingInterceptor', () => {
  let interceptor: HttpLoggingInterceptor;
  let mockLoggerLog: MockInstance;
  let mockLoggerWarn: MockInstance;
  let mockLoggerError: MockInstance;

  beforeEach(() => {
    interceptor = new HttpLoggingInterceptor();
    mockLoggerLog = vi
      .spyOn((interceptor as any).logger, 'log')
      .mockImplementation(() => undefined);
    mockLoggerWarn = vi
      .spyOn((interceptor as any).logger, 'warn')
      .mockImplementation(() => undefined);
    mockLoggerError = vi
      .spyOn((interceptor as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createMockExecutionContext(options: {
    method?: string;
    url?: string;
    statusCode?: number;
    headers?: Record<string, string>;
    body?: unknown;
  }): ExecutionContext {
    const request = {
      method: options.method ?? 'GET',
      originalUrl: options.url ?? '/api/customers',
      url: options.url ?? '/api/customers',
      headers: options.headers ?? { 'user-agent': 'JestTestRunner' },
      ip: '127.0.0.1',
      body: options.body ?? { password: 'secret-password-123', name: 'Acme' },
    };

    const response = {
      statusCode: options.statusCode ?? 200,
    };

    return {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
      getType: () => 'http',
    } as unknown as ExecutionContext;
  }

  it('logs successful HTTP request completion with structured fields', async () => {
    const context = createMockExecutionContext({
      method: 'POST',
      url: '/api/customers',
      statusCode: 201,
      headers: {
        authorization: 'Bearer secret-jwt-token',
        'x-request-id': 'req-12345',
      },
      body: { name: 'Acme Corp', apiKey: 'secret-key' },
    });

    const callHandler: CallHandler = {
      handle: () => of({ id: 'cust-1', name: 'Acme Corp' }),
    };

    await TenantContextStorage.run(async () => {
      TenantContextStorage.setUser({
        userId: 'user-abc',
        email: 'admin@acme.com',
        role: 'ADMIN',
        tenantId: 'tenant-123',
      });
      TenantContextStorage.setRequestMeta({
        requestId: 'req-12345',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
        ip: '192.168.1.1',
        userAgent: 'JestClient/1.0',
      });

      const observable = interceptor.intercept(context, callHandler);
      await new Promise<void>((resolve, reject) => {
        observable.subscribe({
          next: () => {},
          complete: resolve,
          error: reject,
        });
      });
    });

    expect(mockLoggerLog).toHaveBeenCalledTimes(1);
    const loggedRaw = mockLoggerLog.mock.calls[0][0];
    const logged = JSON.parse(loggedRaw);

    expect(logged).toEqual(
      expect.objectContaining({
        type: 'http_request',
        requestId: 'req-12345',
        method: 'POST',
        path: '/api/customers',
        statusCode: 201,
        tenantId: 'tenant-123',
        actorId: 'user-abc',
      }),
    );
    // AUT-4264: the client IP is personal data and stays out of the operational log.
    expect(loggedRaw).not.toContain('192.168.1.1');
    expect(typeof logged.durationMs).toBe('number');
    expect(logged.durationMs).toBeGreaterThanOrEqual(0);

    // Strict security check: payload or sensitive headers must NEVER be present in the log output
    expect(loggedRaw).not.toContain('secret-jwt-token');
    expect(loggedRaw).not.toContain('secret-password-123');
    expect(loggedRaw).not.toContain('secret-key');
  });

  it('logs only :token for the consent-unsubscribe link (AUT-2743)', async () => {
    const token = 'B'.repeat(43);
    const context = createMockExecutionContext({
      method: 'POST',
      url: `/api/public/consent-unsubscribe/${token}`,
    });
    const callHandler: CallHandler = { handle: () => of({ ok: true }) };

    await TenantContextStorage.run(async () => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-unsub',
        traceId: '00000000-0000-4000-8000-000000000002',
        source: 'API',
        ip: '192.168.1.1',
        userAgent: 'JestClient/1.0',
      });
      await new Promise<void>((resolve, reject) => {
        interceptor.intercept(context, callHandler).subscribe({
          next: () => {},
          complete: resolve,
          error: reject,
        });
      });
    });

    const loggedRaw = mockLoggerLog.mock.calls[0][0] as string;
    expect(JSON.parse(loggedRaw).path).toBe(
      '/api/public/consent-unsubscribe/:token',
    );
    expect(loggedRaw).not.toContain(token);
  });

  it('skips logging for unauthenticated health probes', async () => {
    const context = createMockExecutionContext({
      method: 'GET',
      url: '/api/health',
      statusCode: 200,
    });

    const callHandler: CallHandler = {
      handle: () => of({ status: 'ok' }),
    };

    // No TenantContextStorage context
    const observable = interceptor.intercept(context, callHandler);
    await new Promise<void>((resolve, reject) => {
      observable.subscribe({
        next: () => {},
        complete: resolve,
        error: reject,
      });
    });

    expect(mockLoggerLog).not.toHaveBeenCalled();
  });

  it('logs failed request with error status and duration', async () => {
    const context = createMockExecutionContext({
      method: 'GET',
      url: '/api/orders/999',
      statusCode: 404,
    });

    const error = new HttpException('Order not found', HttpStatus.NOT_FOUND);
    const callHandler: CallHandler = {
      handle: () => throwError(() => error),
    };

    await TenantContextStorage.run(async () => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-err-1',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
        ip: '127.0.0.1',
      });

      const observable = interceptor.intercept(context, callHandler);
      await expect(
        new Promise<void>((resolve, reject) => {
          observable.subscribe({
            next: () => {},
            complete: resolve,
            error: reject,
          });
        }),
      ).rejects.toThrow(error);
    });

    expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(mockLoggerWarn.mock.calls[0][0]);

    expect(logged).toEqual(
      expect.objectContaining({
        type: 'http_request',
        requestId: 'req-err-1',
        method: 'GET',
        path: '/api/orders/999',
        statusCode: 404,
        errorName: 'HttpException',
      }),
    );
    expect(typeof logged.durationMs).toBe('number');
  });

  it('logs 500 server error at error level with duration and request ID', async () => {
    const context = createMockExecutionContext({
      method: 'POST',
      url: '/api/invoices',
    });

    const error = new Error('Database connection reset');
    const callHandler: CallHandler = {
      handle: () => throwError(() => error),
    };

    await TenantContextStorage.run(async () => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-500',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
      });

      const observable = interceptor.intercept(context, callHandler);
      await expect(
        new Promise<void>((resolve, reject) => {
          observable.subscribe({
            next: () => {},
            complete: resolve,
            error: reject,
          });
        }),
      ).rejects.toThrow('Database connection reset');
    });

    expect(mockLoggerError).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(mockLoggerError.mock.calls[0][0]);

    expect(logged).toEqual(
      expect.objectContaining({
        type: 'http_request',
        requestId: 'req-500',
        method: 'POST',
        path: '/api/invoices',
        statusCode: 500,
        errorName: 'Error',
      }),
    );
  });

  async function run(url: string, handler: CallHandler): Promise<void> {
    const context = createMockExecutionContext({ url });
    await new Promise<void>((resolve) => {
      interceptor.intercept(context, handler).subscribe({
        complete: resolve,
        error: () => resolve(),
      });
    });
  }

  describe('query string and fragment', () => {
    it('omits the query string from the path on success', async () => {
      await run('/api/customers?search=max@example.com&page=2', { handle: () => of({}) });
      expect(JSON.parse(mockLoggerLog.mock.calls[0][0]).path).toBe('/api/customers');
    });

    it('omits the query string from the path on error', async () => {
      const error = new HttpException('bad', HttpStatus.BAD_REQUEST);
      await run('/api/customers?search=max@example.com&page=2', {
        handle: () => throwError(() => error),
      });
      expect(JSON.parse(mockLoggerWarn.mock.calls[0][0]).path).toBe('/api/customers');
    });

    it('omits the fragment from the path', async () => {
      await run('/api/customers#frag=max@example.com', { handle: () => of({}) });
      expect(JSON.parse(mockLoggerLog.mock.calls[0][0]).path).toBe('/api/customers');
    });

    it('still redacts the approval token in the path', async () => {
      await run('/api/public/estimate-approvals/secret-token?x=1', { handle: () => of({}) });
      expect(JSON.parse(mockLoggerLog.mock.calls[0][0]).path).toBe(
        '/api/public/estimate-approvals/:token',
      );
    });

    it('does not log health probes with a query string', async () => {
      await run('/api/health?probe=1', { handle: () => of({}) });
      expect(mockLoggerLog).not.toHaveBeenCalled();
    });
  });
});
