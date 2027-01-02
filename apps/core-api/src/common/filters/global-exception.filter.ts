import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import * as Sentry from '@sentry/node';
import type { Request, Response } from 'express';
import { failedSaveSignal } from '../logging/operational-signals.js';
import {
  sanitizePrismaErrorForSentry,
  sanitizePrismaErrorMessage,
  sanitizePrismaMeta,
} from '../logging/sanitize-prisma-error.js';
import { applyPdfDownloadCacheControlIfNeeded } from '../pdf/pdf-download-cache.js';
import {
  ApplicationError,
  ConflictError,
  NotFoundError,
  BadRequestError,
  ValidationError,
} from '../errors/application-errors.js';
import {
  isClientSafeOperationalHttpError,
  pickClientSafeHttpErrorDetails,
  pickClientSafeHttpErrorParams,
  pickClientSafeHttpErrorStructuredDetails,
} from '../errors/client-safe-http-error-codes.js';
import { TenantContextStorage } from '../services/tenant-context.storage.js';
import {
  PRISMA_REQUEST_ERROR_CODES,
  resolveHttpStatusFallbackCode,
} from '../errors/http-status-error-codes.js';
import { sanitizeInboundRequestId } from '../utils/request-id.util.js';

/** Wait time sent when a 429 carries no `Retry-After` of its own (AUT-2620). */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

/** Every 429 carries the standard `Retry-After`: an existing header wins, then the body's `retryAfterSeconds`, then the default. */
function ensureRetryAfterHeader(
  response: Response,
  exception: unknown,
  status: number,
): void {
  if (status !== 429 || response.getHeader('Retry-After')) {
    return;
  }
  const body =
    exception instanceof HttpException ? exception.getResponse() : undefined;
  const fromBody = isRecord(body) ? Number(body.retryAfterSeconds) : NaN;
  const seconds =
    Number.isFinite(fromBody) && fromBody >= 1
      ? Math.ceil(fromBody)
      : DEFAULT_RETRY_AFTER_SECONDS;
  response.setHeader('Retry-After', String(seconds));
}

const PRISMA_CLIENT_ERRORS = [
  Prisma.PrismaClientValidationError,
  Prisma.PrismaClientUnknownRequestError,
  Prisma.PrismaClientInitializationError,
  Prisma.PrismaClientRustPanicError,
];

function isPrismaClientError(exception: Error): boolean {
  return PRISMA_CLIENT_ERRORS.some((type) => exception instanceof type);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

type ResolvedError = {
  status: number;
  message: string | string[];
  error?: string;
  code?: string;
  details?: Record<string, string | null>;
  params?: Record<string, string | null>;
  structuredDetails?: Record<string, unknown>;
};

type ErrorRequestContext = {
  requestId: string;
  tenantId?: string;
  actorId?: string;
};

type BodyParserHttpError = Error & {
  expose?: boolean;
  status?: number;
  statusCode?: number;
  type?: unknown;
};

const BODY_PARSER_HTTP_ERROR_TYPES = new Set([
  'entity.too.large',
  'entity.parse.failed',
  'encoding.unsupported',
  'charset.unsupported',
  'request.aborted',
  'request.size.invalid',
]);

const BODY_DECOMPRESSION_ERROR_MESSAGE = 'Invalid request body encoding';

const REQUEST_ID_HEADER = 'x-request-id';

const HTTP_STATUS_DISPLAY_NAMES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  500: 'Internal Server Error',
};

function asBodyParserHttpError(
  exception: Error,
): { status: number; type: string; message: string } | undefined {
  const err = exception as BodyParserHttpError;
  if (err.expose !== true) {
    return undefined;
  }
  const status = err.status ?? err.statusCode;
  if (typeof status !== 'number' || status < 400 || status > 499) {
    return undefined;
  }
  if (
    typeof err.type !== 'string' ||
    !BODY_PARSER_HTTP_ERROR_TYPES.has(err.type)
  ) {
    return undefined;
  }
  return { status, type: err.type, message: err.message };
}

function asBodyDecompressionError(exception: Error): boolean {
  const err = exception as BodyParserHttpError;
  if (err.expose !== true) {
    return false;
  }
  const status = err.status ?? err.statusCode;
  if (status !== HttpStatus.BAD_REQUEST) {
    return false;
  }
  // body-parser tags every other failure with a `type`; only the decompression
  // stream error reaches us untagged, and its zlib code differs per encoding
  // and Node version (Z_DATA_ERROR for gzip/deflate, ERR__… for brotli).
  return typeof err.type !== 'string';
}

function resolveBodyDecompressionError(
  exception: unknown,
  context: ErrorRequestContext,
  logger: Logger,
): ResolvedError | undefined {
  if (!(exception instanceof Error)) {
    return undefined;
  }
  if (!asBodyDecompressionError(exception)) {
    return undefined;
  }

  logger.warn(
    JSON.stringify({
      type: 'body_decompression_error',
      requestId: context.requestId,
    }),
  );

  return {
    status: HttpStatus.BAD_REQUEST,
    message: BODY_DECOMPRESSION_ERROR_MESSAGE,
    code: resolveHttpStatusFallbackCode(HttpStatus.BAD_REQUEST),
  };
}

function readImportJobId(
  exception: unknown,
  request: Request,
): string | undefined {
  const tagged = exception as { importJobId?: unknown };
  if (typeof tagged.importJobId === 'string' && tagged.importJobId.length > 0) {
    return tagged.importJobId;
  }
  const params = request.params as
    { jobId?: unknown; id?: unknown } | undefined;
  if (typeof params?.jobId === 'string') {
    return params.jobId;
  }
  if (typeof params?.id === 'string' && request.path?.includes('/imports/')) {
    return params.id;
  }
  return undefined;
}

function whenCode(code: string | undefined): { code?: string } {
  return code ? { code } : {};
}

function whenParams(params: Record<string, string | null> | undefined): {
  params?: Record<string, string | null>;
} {
  if (!params || Object.keys(params).length === 0) {
    return {};
  }
  return { params };
}

function whenEvent(eventId: string | undefined): { eventId?: string } {
  return eventId ? { eventId } : {};
}

function whenRequestId(
  status: number,
  requestId: string,
): { requestId?: string } {
  if (status < 500) {
    return {};
  }
  return { requestId };
}

/** Body-parser failures reach the filter before the middleware ran, so a correlation ID can still be missing. */
function pickEchoedRequestId(response: Response): string | undefined {
  const value = response.getHeader(REQUEST_ID_HEADER);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function buildErrorRequestContext(
  request: Request,
  response: Response,
): ErrorRequestContext {
  const user = TenantContextStorage.getUser();
  const requestMeta = TenantContextStorage.getRequestMeta();
  const requestId =
    requestMeta?.requestId ??
    sanitizeInboundRequestId(request.headers?.[REQUEST_ID_HEADER]) ??
    pickEchoedRequestId(response) ??
    randomUUID();
  return {
    requestId,
    tenantId: user?.tenantId,
    actorId: user?.userId,
  };
}

/** Echo the correlation ID the middleware would normally have set, leaving an existing one untouched. */
function ensureRequestIdHeader(response: Response, requestId: string): void {
  if (response.headersSent || response.getHeader(REQUEST_ID_HEADER)) {
    return;
  }
  response.setHeader(REQUEST_ID_HEADER, requestId);
}

function resolveBodyParserHttpError(
  exception: unknown,
  context: ErrorRequestContext,
  logger: Logger,
): ResolvedError | undefined {
  if (!(exception instanceof Error)) {
    return undefined;
  }
  const parsed = asBodyParserHttpError(exception);
  if (!parsed) {
    return undefined;
  }

  logger.warn(
    JSON.stringify({
      type: parsed.type,
      requestId: context.requestId,
    }),
  );

  return {
    status: parsed.status,
    message: parsed.message,
    code: resolveHttpStatusFallbackCode(parsed.status),
  };
}

function resolveParserError(
  exception: unknown,
  context: ErrorRequestContext,
  logger: Logger,
): ResolvedError | undefined {
  const cause =
    exception instanceof HttpException ? exception.cause : exception;
  const result =
    resolveBodyParserHttpError(cause, context, logger) ??
    resolveBodyDecompressionError(cause, context, logger);
  if (
    exception instanceof HttpException &&
    result?.status !== exception.getStatus()
  ) {
    return undefined;
  }
  return result;
}

/** The allowlisted extras a client may see for an operational error. Empty for any other body. */
function pickClientSafeFields(
  safeBody: Record<string, unknown> | undefined,
): Pick<ResolvedError, 'details' | 'params' | 'structuredDetails'> {
  if (!safeBody) {
    return { details: {}, params: {}, structuredDetails: {} };
  }
  return {
    details: pickClientSafeHttpErrorDetails(safeBody),
    params: pickClientSafeHttpErrorParams(safeBody),
    structuredDetails: pickClientSafeHttpErrorStructuredDetails(safeBody),
  };
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    const context = buildErrorRequestContext(request, response);

    const resolved = this.resolveException(exception, context);
    const eventId = this.captureSentryIfInternal(
      exception,
      resolved.status,
      context,
      request,
    );

    this.signalFailedSave(request.method, resolved.status, context);

    applyPdfDownloadCacheControlIfNeeded(request, response);

    const writeBody = () => {
      ensureRequestIdHeader(response, context.requestId);
      ensureRetryAfterHeader(response, exception, resolved.status);
      response.status(resolved.status).json({
        statusCode: resolved.status,
        message: resolved.message,
        error: resolved.error || this.getHttpStatusName(resolved.status),
        ...whenCode(resolved.code),
        ...(resolved.details ?? {}),
        ...whenParams(resolved.params),
        ...(resolved.structuredDetails ?? {}),
        ...whenEvent(eventId),
        ...whenRequestId(resolved.status, context.requestId),
      });
    };
    const flush = (Sentry as { flush?: (timeout: number) => Promise<unknown> })
      .flush;
    const sentryConfigured = Boolean(process.env.SENTRY_DSN?.trim());
    if (
      resolved.status >= 500 &&
      sentryConfigured &&
      typeof flush === 'function'
    ) {
      void Promise.resolve(flush(2000)).finally(writeBody);
      return;
    }
    writeBody();
  }

  /** AUT-4264: raises the "save failed" alert. */
  private signalFailedSave(
    method: string,
    statusCode: number,
    { requestId, tenantId }: ErrorRequestContext,
  ): void {
    const line = failedSaveSignal({ method, statusCode, requestId, tenantId });
    if (line) this.logger.error(line);
  }

  private resolveException(
    exception: unknown,
    context: ErrorRequestContext,
  ): ResolvedError {
    if (exception instanceof HttpException) {
      return (
        resolveParserError(exception, context, this.logger) ??
        this.handleHttpException(exception, context)
      );
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.handlePrismaError(exception, context);
    }
    if (exception instanceof ApplicationError) {
      return this.handleApplicationError(exception);
    }
    const parserError = resolveParserError(exception, context, this.logger);
    if (parserError) {
      return parserError;
    }
    if (exception instanceof Error) {
      return this.handleGenericError(exception, context);
    }
    return this.handleUnknownError(exception, context);
  }

  private handleHttpException(
    exception: HttpException,
    context: ErrorRequestContext,
  ): ResolvedError {
    const status = exception.getStatus();
    const responseBody = exception.getResponse();
    const body = isRecord(responseBody) ? responseBody : undefined;
    const responseCode = typeof body?.code === 'string' ? body.code : undefined;
    // Only an allowlisted code makes the body safe to forward in production.
    const safeBody =
      body && isClientSafeOperationalHttpError(body) ? body : undefined;
    const isProductionServerError =
      status >= 500 && process.env.NODE_ENV === 'production';

    if (isProductionServerError) {
      this.logProductionHttpError(
        exception,
        responseCode,
        context,
        safeBody !== undefined,
      );
    }

    const isMasked = isProductionServerError && !safeBody;
    return {
      status,
      message: isMasked
        ? this.serverErrorMessage(context.requestId)
        : (body?.message as string | string[]) ||
          // A coded answer without text carries its code, never the HTTP phrase ("Conflict Exception", AUT-2477).
          (safeBody && responseCode) ||
          exception.message,
      error: body?.error as string | undefined,
      code: (safeBody && responseCode) || resolveHttpStatusFallbackCode(status),
      ...pickClientSafeFields(safeBody),
    };
  }

  /** A client-safe 5xx is an operational gate (warn, no stack); any other one is an unexpected failure (error + stack). */
  private logProductionHttpError(
    exception: HttpException,
    responseCode: string | undefined,
    context: ErrorRequestContext,
    isClientSafe: boolean,
  ): void {
    const logPayload = JSON.stringify({
      type: 'http_error',
      requestId: context.requestId,
      statusCode: exception.getStatus(),
      errorName: exception.constructor.name,
      message: exception.message,
      ...(responseCode ? { code: responseCode } : {}),
      ...(context.tenantId ? { tenantId: context.tenantId } : {}),
      ...(context.actorId ? { actorId: context.actorId } : {}),
    });
    if (isClientSafe) {
      this.logger.warn(logPayload);
    } else {
      this.logger.error(logPayload, exception.stack);
    }
  }

  private handlePrismaError(
    exception: Prisma.PrismaClientKnownRequestError,
    context: ErrorRequestContext,
  ): ResolvedError {
    const logPayload = {
      type: 'prisma_error',
      requestId: context.requestId,
      code: exception.code,
      meta: sanitizePrismaMeta(exception.meta),
      ...(context.tenantId ? { tenantId: context.tenantId } : {}),
      ...(context.actorId ? { actorId: context.actorId } : {}),
    };
    // A value outside the column range is a client input error, not a server fault.
    if (exception.code === 'P2020') {
      this.logger.warn(JSON.stringify(logPayload));
    } else {
      this.logger.error(JSON.stringify(logPayload));
    }

    switch (exception.code) {
      case 'P2000':
        return {
          status: HttpStatus.BAD_REQUEST,
          message: 'The provided value is too long for one of the columns.',
          code: PRISMA_REQUEST_ERROR_CODES.P2000,
        };
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          message: 'A record with this value already exists.',
          code: PRISMA_REQUEST_ERROR_CODES.P2002,
        };
      case 'P2003':
        return {
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          message:
            'This operation cannot be completed because of a related record.',
          code: PRISMA_REQUEST_ERROR_CODES.P2003,
        };
      case 'P2020':
        return {
          status: HttpStatus.BAD_REQUEST,
          message: 'A number is outside the allowed range.',
          code: PRISMA_REQUEST_ERROR_CODES.P2020,
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          message: 'The requested record was not found.',
          code: PRISMA_REQUEST_ERROR_CODES.P2025,
        };
      default:
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          message: 'An unexpected database error occurred.',
          code: resolveHttpStatusFallbackCode(HttpStatus.INTERNAL_SERVER_ERROR),
        };
    }
  }

  private handleApplicationError(exception: ApplicationError): ResolvedError {
    let status: number = HttpStatus.BAD_REQUEST;
    if (exception instanceof ConflictError) {
      status = HttpStatus.CONFLICT;
    } else if (exception instanceof NotFoundError) {
      status = HttpStatus.NOT_FOUND;
    } else if (
      exception instanceof BadRequestError ||
      exception instanceof ValidationError
    ) {
      status = HttpStatus.BAD_REQUEST;
    }
    return {
      status,
      message: exception.message,
      code: resolveHttpStatusFallbackCode(status),
    };
  }

  private handleGenericError(
    exception: Error,
    context: ErrorRequestContext,
  ): ResolvedError {
    const isPrisma = isPrismaClientError(exception);
    const loggedError = isPrisma
      ? sanitizePrismaErrorForSentry(exception)
      : exception;
    const logPayload = {
      type: 'http_error',
      requestId: context.requestId,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      errorName: exception.constructor.name,
      message: isPrisma
        ? sanitizePrismaErrorMessage(exception.message)
        : exception.message,
      ...(context.tenantId ? { tenantId: context.tenantId } : {}),
      ...(context.actorId ? { actorId: context.actorId } : {}),
    };
    this.logger.error(JSON.stringify(logPayload), loggedError.stack);

    // Prisma texts quote the query with its arguments (tenant id), so no environment returns them.
    const message =
      process.env.NODE_ENV === 'production' || isPrisma
        ? this.serverErrorMessage(context.requestId)
        : exception.message;
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message,
      code: resolveHttpStatusFallbackCode(HttpStatus.INTERNAL_SERVER_ERROR),
    };
  }

  private handleUnknownError(
    exception: unknown,
    context: ErrorRequestContext,
  ): ResolvedError {
    const logPayload = {
      type: 'unknown_error',
      requestId: context.requestId,
      error: String(exception),
      ...(context.tenantId ? { tenantId: context.tenantId } : {}),
      ...(context.actorId ? { actorId: context.actorId } : {}),
    };
    this.logger.error(JSON.stringify(logPayload));
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: this.serverErrorMessage(context.requestId),
      code: resolveHttpStatusFallbackCode(HttpStatus.INTERNAL_SERVER_ERROR),
    };
  }

  /** The message for a masked 5xx. It names the request id so the user can quote it to support. */
  private serverErrorMessage(requestId: string): string {
    return `Something went wrong (ref: ${requestId})`;
  }

  private captureSentryIfInternal(
    exception: unknown,
    status: number,
    context: ErrorRequestContext,
    request: Request,
  ): string | undefined {
    if (status < 500) {
      return undefined;
    }
    try {
      const jobId = readImportJobId(exception, request);
      const tags: Record<string, string> = { requestId: context.requestId };
      if (jobId) {
        tags.jobId = jobId;
      }
      const sentryException =
        exception instanceof Error && isPrismaClientError(exception)
          ? sanitizePrismaErrorForSentry(exception)
          : exception;
      const captured = Sentry.captureException(sentryException, { tags });
      return captured || undefined;
    } catch {
      return undefined;
    }
  }

  private getHttpStatusName(status: number): string {
    return HTTP_STATUS_DISPLAY_NAMES[status] ?? (HttpStatus[status] || 'Error');
  }
}
