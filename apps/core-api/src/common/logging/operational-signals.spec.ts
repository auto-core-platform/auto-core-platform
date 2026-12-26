import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  InternalServerErrorException,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { throwError } from 'rxjs';
import { enqueueOrGeneratePdf } from '../pdf/pdf-generation-dispatch.js';
import { HttpLoggingInterceptor } from './http-logging.interceptor.js';
import { mailFailureSignal } from './operational-signals.js';

const terraform = readFileSync(
  path.resolve(
    import.meta.dirname,
    '../../../../../infra/monitoring_operations_alerts.tf',
  ),
  'utf8',
);

/** HCL string escapes used here are also JSON escapes. */
function alertPattern(name: string): RegExp {
  const literal = new RegExp(`^ +${name} += ("(?:[^"\\\\]|\\\\.)*")$`, 'm').exec(
    terraform,
  )?.[1];
  if (!literal) throw new Error(`No alert pattern ${name}`);
  return new RegExp(JSON.parse(literal) as string);
}

async function logFailedRequest(method: string): Promise<string> {
  const interceptor = new HttpLoggingInterceptor();
  const logger = (
    interceptor as unknown as { logger: { error: () => void } }
  ).logger;
  const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
  const context = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ method, originalUrl: '/api/invoices', headers: {} }),
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as unknown as ExecutionContext;
  const failing: CallHandler = {
    handle: () => throwError(() => new InternalServerErrorException()),
  };
  await new Promise<void>((resolve) => {
    interceptor
      .intercept(context, failing)
      .subscribe({ error: () => resolve() });
  });
  return (error.mock.calls[0] as unknown as [string])[0];
}

describe('operations alert signals (AUT-4264)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('matches a failed save, not a failed read', async () => {
    const pattern = alertPattern('failed_save');
    expect(await logFailedRequest('POST')).toMatch(pattern);
    expect(await logFailedRequest('GET')).not.toMatch(pattern);
  });

  it('matches a PDF that could not be queued', async () => {
    const logger = { warn: jest.fn(), error: jest.fn() };
    await expect(
      enqueueOrGeneratePdf({
        kind: 'invoice',
        resourceId: 'invoice-1',
        resourceName: 'invoice',
        tenantId: 'tenant-1',
        targetBaseUrl: 'https://worker.example',
        nodeEnv: 'production',
        cloudTasks: {
          isEnabled: () => true,
          enqueuePdfGeneration: () => Promise.reject(new Error('quota')),
        },
        logger,
        clearError: () => Promise.resolve(),
        generateInline: () => Promise.resolve(null),
        storeEnqueueError: () => Promise.resolve(),
      }),
    ).rejects.toThrow(InternalServerErrorException);

    expect(logger.error.mock.calls[0]?.[0]).toMatch(
      alertPattern('pdf_failure'),
    );
  });

  it('matches a mail failure and carries ids and codes only', () => {
    const line = mailFailureSignal({
      source: 'notification_outbox',
      id: 'outbox-1',
      tenantId: 'tenant-1',
      code: 'RECIPIENT_REJECTED',
    });
    expect(line).toMatch(alertPattern('mail_failure'));
    expect(Object.keys(JSON.parse(line) as object)).toEqual([
      'type',
      'source',
      'id',
      'tenantId',
      'code',
    ]);
  });
});
