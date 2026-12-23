import { HttpException, HttpStatus } from '@nestjs/common';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../../common/errors/application-errors.js';
import type { ScannerModule } from '../../../permissions/operation-table.scanner.js';
import { ScannerBusinessError, ScannerError } from '../scanner-errors.js';

/** A domain failure as the contract reports it: `StatusCode`, technical `Message` and the key of `DisplayMessage`. */
export type ScannerFailure = {
  statusCode: string;
  message: string;
  displayKey: string;
};

type FailureType = 1 | 2 | 3 | 4;

/** Context `CC` per module (ADR-0044 section 1). Article and storage info share the article and storage contexts. */
const MODULE_CONTEXT: Record<ScannerModule, string> = {
  ARTICLE_STORAGE_INFO: '01',
  ARTICLE_ACCEPTING: '03',
  ARTICLE_STORING: '04',
  INVENTORY: '05',
  DEPOT_ORDER: '06',
  CUSTOMER_ORDER: '07',
};

const AUTH_CONFIG_CONTEXT = '09';

const TYPE_MESSAGES: Record<FailureType, string> = {
  1: 'Bad request.',
  2: 'The request conflicts with the current state.',
  3: 'Configuration error.',
  4: 'Not found.',
};

/** Fixed failures raised by the adapter itself, in the auth/config context. */
export const ADAPTER_FAILURES = {
  UNSUPPORTED_OPERATION: failure(
    1,
    AUTH_CONFIG_CONTEXT,
    '01',
    'Operation is not supported.',
  ),
  SOAP_ACTION_MISMATCH: failure(
    1,
    AUTH_CONFIG_CONTEXT,
    '02',
    'SOAPAction does not match the request body.',
  ),
} as const;

function failure(
  type: FailureType,
  context: string,
  index: string,
  message: string,
): ScannerFailure {
  const statusCode = `A${type}${context}${index}`;
  return { statusCode, message, displayKey: `scanner.errors.${statusCode}` };
}

function generic(type: FailureType, context: string): ScannerFailure {
  return {
    statusCode: `A${type}${context}01`,
    message: TYPE_MESSAGES[type],
    displayKey: `scanner.errors.type${type}`,
  };
}

function typeOfStatus(status: number): FailureType | null {
  if (status === Number(HttpStatus.BAD_REQUEST)) return 1;
  if (
    status === Number(HttpStatus.CONFLICT) ||
    status === Number(HttpStatus.UNPROCESSABLE_ENTITY)
  ) {
    return 2;
  }
  if (status === Number(HttpStatus.FORBIDDEN)) return 3;
  if (status === Number(HttpStatus.NOT_FOUND)) return 4;
  return null;
}

function typeOfDomainError(error: unknown): FailureType | null {
  if (error instanceof ConflictError) return 2;
  if (error instanceof NotFoundError) return 4;
  if (error instanceof BadRequestError || error instanceof ValidationError) {
    return 1;
  }
  return null;
}

/**
 * Maps a domain error to the contract's business error, or null when it is not one (the caller then lets it
 * become a SOAP fault). The mapping reads only the error type and status, never its message or details, so no
 * request data and no internal text reaches the scanner.
 */
export function mapScannerFailure(
  error: unknown,
  module: ScannerModule | undefined,
): ScannerFailure | null {
  if (error instanceof ScannerError) {
    return {
      statusCode: error.soapStatusCode,
      message: SCANNER_ERROR_MESSAGES[error.code],
      displayKey: `scanner.errors.${error.soapStatusCode}`,
    };
  }
  if (error instanceof ScannerBusinessError) {
    return {
      statusCode: error.soapStatusCode,
      message: error.technicalMessage,
      displayKey: `scanner.errors.${error.soapStatusCode}`,
    };
  }
  const context = module ? MODULE_CONTEXT[module] : AUTH_CONFIG_CONTEXT;
  const type =
    error instanceof HttpException
      ? typeOfStatus(error.getStatus())
      : typeOfDomainError(error);
  return type ? generic(type, context) : null;
}

const SCANNER_ERROR_MESSAGES: Record<ScannerError['code'], string> = {
  SCANNER_INSTALLATION_UNKNOWN: 'Installation is not registered.',
  SCANNER_USER_NOT_LINKED: 'User is not linked.',
  SCANNER_INSTALLATION_BLOCKED: 'Installation is blocked.',
  SCANNER_USER_BLOCKED: 'User is blocked.',
  SCANNER_MODULE_DISABLED: 'Module is not enabled.',
  SCANNER_PERMISSION_DENIED: 'User is not permitted.',
  SCANNER_STORAGE_UNKNOWN: 'Storage is not mapped.',
  SCANNER_SITE_NOT_ALLOWED: 'User has no access to the site.',
  SCANNER_SITE_CHANGE_REFUSED: 'Site change requires a transfer order.',
};
