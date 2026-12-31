import {
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

export const E_INVOICE_PREVIEW_STALE_CODE = 'E_INVOICE_PREVIEW_STALE';
export const E_INVOICE_FACTS_INCOMPLETE_CODE = 'E_INVOICE_FACTS_INCOMPLETE';
export const E_INVOICE_VALIDATION_FAILED_CODE = 'E_INVOICE_VALIDATION_FAILED';
export const E_INVOICE_VALIDATOR_UNAVAILABLE_CODE =
  'E_INVOICE_VALIDATOR_UNAVAILABLE';

/**
 * The validated preview no longer matches what would be committed. Thrown inside the commit
 * transaction, so that everything is rolled back before the preflight is repeated (ADR-0054 §4).
 */
export class EInvoicePreviewStale extends ConflictException {
  constructor() {
    super({
      code: E_INVOICE_PREVIEW_STALE_CODE,
      message:
        'The invoice changed while its e-invoice was being checked. Please try again.',
    });
  }
}

export const eInvoiceFactsIncomplete = (
  message: string,
  details: {
    missingFields?: readonly string[];
    /** 1-based */
    lineNumber?: string;
    taxRate?: string;
  } = {},
) =>
  new UnprocessableEntityException({
    code: E_INVOICE_FACTS_INCOMPLETE_CODE,
    message,
    ...details,
  });

export const eInvoiceValidationFailed = (ruleIds: string[]) =>
  new UnprocessableEntityException({
    code: E_INVOICE_VALIDATION_FAILED_CODE,
    message: `The e-invoice failed validation: ${ruleIds.join(', ')}.`,
  });

export const eInvoiceValidatorUnavailable = () =>
  new ServiceUnavailableException({
    code: E_INVOICE_VALIDATOR_UNAVAILABLE_CODE,
    message: 'The e-invoice check is not available. Please try again later.',
  });
