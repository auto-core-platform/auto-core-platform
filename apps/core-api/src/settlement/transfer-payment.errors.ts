import { BadRequestException, ConflictException } from '@nestjs/common';

export const TRANSFER_ERROR_CODES = {
  INVOICE_NOT_ISSUED: 'INVOICE_NOT_ISSUED',
  INVOICE_ALREADY_PAID: 'INVOICE_ALREADY_PAID',
  TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING: 'TRANSFER_AMOUNT_EXCEEDS_OUTSTANDING',
  TRANSFER_AMOUNT_INVALID: 'TRANSFER_AMOUNT_INVALID',
  TRANSFER_DATE_IN_FUTURE: 'TRANSFER_DATE_IN_FUTURE',
  TRANSFER_PAYMENT_NOT_REVERSIBLE: 'TRANSFER_PAYMENT_NOT_REVERSIBLE',
  TRANSFER_PAYMENT_PENDING: 'TRANSFER_PAYMENT_PENDING',
  /** AUT-2945: customer credit payout / offset. */
  CREDIT_AMOUNT_EXCEEDS_CREDIT: 'CREDIT_AMOUNT_EXCEEDS_CREDIT',
  CREDIT_NOT_AVAILABLE: 'CREDIT_NOT_AVAILABLE',
  CREDIT_OFFSET_TARGET_INVALID: 'CREDIT_OFFSET_TARGET_INVALID',
  CREDIT_MOVEMENT_NOT_REVERSIBLE: 'CREDIT_MOVEMENT_NOT_REVERSIBLE',
} as const;

export function transferConflict(
  code: keyof typeof TRANSFER_ERROR_CODES,
  message: string,
): ConflictException {
  return new ConflictException({ code, message });
}

export function transferBadRequest(
  code: keyof typeof TRANSFER_ERROR_CODES,
  message: string,
): BadRequestException {
  return new BadRequestException({ code, message });
}
