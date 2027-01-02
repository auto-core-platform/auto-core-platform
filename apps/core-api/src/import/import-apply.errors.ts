import { HttpException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ImportWorkerLeaseLostError } from './import-worker.errors.js';
import {
  CONNECTION_NODE_CODES,
  isRetryableTransactionError,
  RETRYABLE_PG_SQLSTATES,
  RETRYABLE_PRISMA_CODES,
} from '../common/prisma/is-retryable-transaction-error.js';
import {
  isTransientImportStorageReadError,
  TRANSIENT_STORAGE_CODE,
} from './import-worker-retry.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  CONSTRAINT_ROW_ERROR_CODES,
  constraintRowError,
  readConstraintViolation,
} from './import-apply-constraint.js';
import { PRISMA_REQUEST_ERROR_CODES } from '../common/errors/http-status-error-codes.js';

/** Row error codes a re-apply retries. Business rejections are not in this set. */
export const TECHNICAL_IMPORT_ROW_ERROR_CODES: ReadonlySet<string> = new Set([
  IMPORT_ERROR_CODES.APPLY_FAILED,
  // A parent imported later or a concurrent write can clear these.
  ...CONSTRAINT_ROW_ERROR_CODES,
  'lease_lost',
  ...RETRYABLE_PRISMA_CODES,
  ...RETRYABLE_PG_SQLSTATES,
  ...CONNECTION_NODE_CODES,
  ...TRANSIENT_STORAGE_CODE,
]);

export function isTechnicalImportRowErrorCode(code: string): boolean {
  return TECHNICAL_IMPORT_ROW_ERROR_CODES.has(code);
}

export type ImportApplyErrorKind = 'lease_lost' | 'retryable' | 'row' | 'fatal';

export type ImportApplyFailureReason =
  'retry_exhausted' | 'poison_cap' | 'apply_error' | 'apply_seq_missing';

/** Short label for import.job.failed logs (Prisma code or error name). */
export function describeImportApplyCause(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code;
  }
  if (error instanceof ImportRowGroupError && error.causeCode) {
    return `${error.name}(${error.causeCode})`;
  }
  return error instanceof Error ? error.name : 'unknown';
}

export type ImportJobFailureDetail = {
  code: string;
  message: string;
};

/** The import error code and message of a rejected request, for the failed job. */
export function readImportFailureDetail(
  error: unknown,
): ImportJobFailureDetail | undefined {
  if (!(error instanceof HttpException)) {
    return undefined;
  }
  const response = error.getResponse();
  const body =
    typeof response === 'object' && response !== null
      ? (response as Record<string, unknown>)
      : {};
  if (typeof body.code !== 'string') {
    return undefined;
  }
  return {
    code: body.code,
    message: typeof body.message === 'string' ? body.message : error.message,
  };
}

export class ApplyRowStaleError extends Error {
  constructor(message = 'Import row plan is stale') {
    super(message);
    this.name = 'ApplyRowStaleError';
  }
}

export class ImportDuplicateCreateInJobError extends Error {
  constructor(
    message = 'Duplicate create: this external_id was already applied from another row in this import job',
  ) {
    super(message);
    this.name = 'ImportDuplicateCreateInJobError';
  }
}

/** Row-level domain failure surfaced from HTTP writers during apply (404/409/422, coded 400). */
export class ImportRowDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** Values for the translated text of `code`. */
    readonly params?: Record<string, string>,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'ImportRowDomainError';
  }
}

export type RowApplyError = {
  code: string;
  message: string;
  /** Import field the error is about. */
  field?: string;
  params?: Record<string, string>;
};

/** One failure that refuses several rows at once, because they are only written together. */
export class ImportRowGroupError extends ImportRowDomainError {
  constructor(
    /** Error of the row that was being applied. */
    own: RowApplyError,
    readonly others: ReadonlyArray<{ rowNo: number; error: RowApplyError }>,
    /** Database code behind the refusal, for the log only. */
    readonly causeCode?: string,
  ) {
    super(own.code, own.message, own.params, own.field);
    this.name = 'ImportRowGroupError';
  }
}

/** Sync apply exhausted in-process retries for a retryable error; job may be resumed. */
export class ImportApplyRetryExhaustedError extends Error {
  constructor(readonly cause: unknown) {
    super('Import apply retryable attempts exhausted');
    this.name = 'ImportApplyRetryExhaustedError';
  }
}

function isPrismaRowConstraint(
  error: Prisma.PrismaClientKnownRequestError,
): boolean {
  // P2020: a value of this row does not fit its column.
  return ['P2002', 'P2003', 'P2020', 'P2025'].includes(error.code);
}

function isRowConstraintError(error: unknown): boolean {
  if (
    error instanceof ApplyRowStaleError ||
    error instanceof ImportDuplicateCreateInJobError ||
    error instanceof ImportRowDomainError ||
    // A row that vanished mid-apply is a row-level failure, whether Prisma
    // reported it as P2025 or the tenant extension mapped it to 404.
    error instanceof NotFoundException
  ) {
    return true;
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    isPrismaRowConstraint(error)
  ) {
    return true;
  }
  // Unique, foreign key and check violations, however Prisma wraps them.
  return readConstraintViolation(error) !== undefined;
}

/** Classifies apply errors for retry, row ERROR, or job-level failure. */
export function classifyImportApplyError(error: unknown): ImportApplyErrorKind {
  if (error instanceof ImportWorkerLeaseLostError) {
    return 'lease_lost';
  }
  if (error instanceof ImportApplyRetryExhaustedError) {
    return 'fatal';
  }
  if (
    isRetryableTransactionError(error) ||
    isTransientImportStorageReadError(error)
  ) {
    return 'retryable';
  }
  if (isRowConstraintError(error)) {
    return 'row';
  }
  return 'fatal';
}

export function isRowLevelApplyError(error: unknown): boolean {
  return classifyImportApplyError(error) === 'row';
}

export function coerceWriteRowToDomainError(error: unknown): unknown {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    const response = error.getResponse();
    const body =
      typeof response === 'object' && response !== null
        ? (response as Record<string, unknown>)
        : {};
    // A 400 is a row failure only with a domain code; an uncoded one stays fatal.
    const isDomain400 = status === 400 && typeof body.code === 'string';
    if (isDomain400 || status === 404 || status === 409 || status === 422) {
      const code =
        typeof body.code === 'string'
          ? body.code
          : IMPORT_ERROR_CODES.APPLY_FAILED;
      const message =
        typeof body.message === 'string'
          ? body.message
          : 'Row failed during apply';
      return new ImportRowDomainError(code, message);
    }
  }
  return error;
}

/** The code and message stored on a row that failed during apply. */
export function toRowApplyError(
  error: unknown,
  mapping?: Prisma.JsonValue,
): RowApplyError {
  if (error instanceof ApplyRowStaleError) {
    return { code: IMPORT_ERROR_CODES.ROW_STALE, message: error.message };
  }
  if (error instanceof ImportDuplicateCreateInJobError) {
    return {
      code: IMPORT_ERROR_CODES.DUPLICATE_EXTERNAL_ID_IN_FILE,
      message: error.message,
    };
  }
  if (error instanceof ImportRowDomainError) {
    const { code, message, params, field } = error;
    return {
      code,
      message,
      ...(params ? { params } : {}),
      ...(field ? { field } : {}),
    };
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2020'
  ) {
    return {
      code: PRISMA_REQUEST_ERROR_CODES.P2020,
      message: 'A number is outside the allowed range',
    };
  }
  return (
    constraintRowError(error, mapping) ?? {
      code: IMPORT_ERROR_CODES.APPLY_FAILED,
      message: 'Row failed during apply',
    }
  );
}

export function resolveImportExternalId(
  payload: Record<string, unknown>,
  rowExternalId: string | null,
): string {
  const raw = payload.external_id ?? rowExternalId ?? '';
  if (typeof raw === 'string') {
    return raw;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw);
  }
  return '';
}
