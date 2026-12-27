import {
  ConflictException,
  HttpException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { TseProviderError } from './german-tse.types.js';

export const GERMAN_SETUP_ERROR_CODES = {
  NOT_CONFIGURED: 'CASH_REGISTER_TSE_NOT_CONFIGURED',
  UNAVAILABLE: 'CASH_REGISTER_TSE_UNAVAILABLE',
  REJECTED: 'CASH_REGISTER_TSE_REJECTED',
  EXPORT_PENDING: 'CASH_REGISTER_TSE_EXPORT_PENDING',
  NOT_CLOSED: 'CASH_REGISTER_NOT_CLOSED',
  CLOSINGS_NOT_TRANSFERRED: 'CASH_REGISTER_CLOSINGS_NOT_TRANSFERRED',
} as const;

export function tseNotConfigured() {
  return new UnprocessableEntityException({
    code: GERMAN_SETUP_ERROR_CODES.NOT_CONFIGURED,
    message: 'The TSE access is not set up for this company.',
  });
}

export function tseRejected() {
  return new UnprocessableEntityException({
    code: GERMAN_SETUP_ERROR_CODES.REJECTED,
    message: 'The TSE provider refused this step.',
  });
}

export function tseExportPending() {
  return new ConflictException({
    code: GERMAN_SETUP_ERROR_CODES.EXPORT_PENDING,
    message: 'The TSE export is not ready yet. Try again later.',
  });
}

export function closingsNotTransferred() {
  return new ConflictException({
    code: GERMAN_SETUP_ERROR_CODES.CLOSINGS_NOT_TRANSFERRED,
    message: 'Not every closing has reached the DSFinV-K service yet.',
  });
}

/** Maps a provider failure to a fixed answer; nothing of the provider's answer is passed on. */
export function toGermanSetupError(error: unknown): HttpException {
  if (!(error instanceof TseProviderError)) throw error;
  if (error.kind === 'not_configured') return tseNotConfigured();
  if (error.kind === 'unavailable') {
    return new ServiceUnavailableException({
      code: GERMAN_SETUP_ERROR_CODES.UNAVAILABLE,
      message: 'The TSE is not available. Try again later.',
    });
  }
  return tseRejected();
}
