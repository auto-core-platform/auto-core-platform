import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  InternalServerErrorException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../errors/application-errors.js';
import { GlobalExceptionFilter } from '../filters/global-exception.filter.js';
import { enqueueOrGeneratePdf } from '../pdf/pdf-generation-dispatch.js';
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

/** Runs the real exception filter and returns what it logged at error level. */
function filterErrorLines(method: string, error: unknown): string[] {
  const logged = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => {});
  const response = {
    headersSent: false,
    getHeader: () => undefined,
    setHeader: () => {},
    status: () => ({ json: () => {} }),
  };
  new GlobalExceptionFilter().catch(error, {
    switchToHttp: () => ({
      getRequest: () => ({ method, headers: {}, path: '/api/invoices' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost);
  return logged.mock.calls.map(([line]) => String(line));
}

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: 'test',
  });

describe('operations alert signals (AUT-4264)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'matches a %s that failed with a server error',
    (method) => {
      const lines = filterErrorLines(method, new Error('connection lost'));
      expect(
        lines.filter((line) => alertPattern('failed_save').test(line)),
      ).toHaveLength(1);
    },
  );

  it.each([
    ['ConflictError', new ConflictError('The reservation changed.')],
    ['NotFoundError', new NotFoundError('Gone')],
    ['BadRequestError', new BadRequestError('Bad')],
    ['Prisma P2002', prismaError('P2002')],
    ['Prisma P2003', prismaError('P2003')],
    ['Prisma P2025', prismaError('P2025')],
  ])('does not match a POST answered with 4xx (%s)', (_name, error) => {
    for (const line of filterErrorLines('POST', error)) {
      expect(line).not.toMatch(alertPattern('failed_save'));
    }
  });

  it('does not match a failed read', () => {
    for (const line of filterErrorLines('GET', new Error('connection lost'))) {
      expect(line).not.toMatch(alertPattern('failed_save'));
    }
  });

  it('matches a PDF that could not be queued', async () => {
    const logger = { warn: vi.fn(), error: vi.fn() };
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
