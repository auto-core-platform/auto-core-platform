import {
  ConflictException,
  HttpException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SETTLEMENT_ERROR_CODES } from '../../settlement/settlement.constants.js';
import { AtProviderError } from './austrian-setup.types.js';

export const AUSTRIAN_SETUP_ERROR_CODES = {
  FINANZONLINE_USER_MISSING: 'FINANZONLINE_USER_MISSING',
  FINANZONLINE_LOGIN_REJECTED: 'FINANZONLINE_LOGIN_REJECTED',
  FINANZONLINE_COMPANY_DATA_MISSING: 'FINANZONLINE_COMPANY_DATA_MISSING',
  PROVIDER_REJECTED: 'FISKALY_SETUP_REJECTED',
  RECEIPTS_WAITING: 'CASH_REGISTER_RECEIPTS_WAITING',
  STATE_CONFLICT: 'CASH_REGISTER_STATE_CONFLICT',
} as const;

export function refusedStep(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

export function conflictStep(code: string, message: string) {
  return new ConflictException({ code, message });
}

/** Maps a provider failure to a fixed answer; nothing of the provider's answer is passed on. */
export function toSetupHttpError(error: unknown): HttpException {
  if (!(error instanceof AtProviderError)) throw error;
  if (error.kind !== 'rejected') {
    return new ServiceUnavailableException({
      code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      message: 'The signing provider is not available. Try again later.',
    });
  }
  return error.step === 'authenticateFinanzOnline'
    ? refusedStep(
        AUSTRIAN_SETUP_ERROR_CODES.FINANZONLINE_LOGIN_REJECTED,
        'FinanzOnline did not accept this register user.',
      )
    : refusedStep(
        AUSTRIAN_SETUP_ERROR_CODES.PROVIDER_REJECTED,
        'The signing provider refused this step.',
      );
}
