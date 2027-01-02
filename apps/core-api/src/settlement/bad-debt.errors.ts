import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export const BAD_DEBT_ERROR_CODES = {
  BAD_DEBT_NOT_POSSIBLE: 'BAD_DEBT_NOT_POSSIBLE',
  BAD_DEBT_AMOUNT_INVALID: 'BAD_DEBT_AMOUNT_INVALID',
  BAD_DEBT_DATE_INVALID: 'BAD_DEBT_DATE_INVALID',
  BAD_DEBT_PAYMENT_PENDING: 'BAD_DEBT_PAYMENT_PENDING',
  BAD_DEBT_ALREADY_REVERSED: 'BAD_DEBT_ALREADY_REVERSED',
  BAD_DEBT_HAS_RECOVERY: 'BAD_DEBT_HAS_RECOVERY',
  BAD_DEBT_NOT_FOUND: 'BAD_DEBT_NOT_FOUND',
  BAD_DEBT_REQUEST_MISMATCH: 'BAD_DEBT_REQUEST_MISMATCH',
  BAD_DEBT_FEE_INVALID: 'BAD_DEBT_FEE_INVALID',
  BAD_DEBT_PAYMENT_BEFORE_WRITE_OFF: 'BAD_DEBT_PAYMENT_BEFORE_WRITE_OFF',
  BAD_DEBT_NEWER_RECOVERY_FIRST: 'BAD_DEBT_NEWER_RECOVERY_FIRST',
  BAD_DEBT_RECOVERY_CREDITED: 'BAD_DEBT_RECOVERY_CREDITED',
} as const;

export const badDebtNotPossible = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_NOT_POSSIBLE,
    message: 'This invoice cannot be written off as bad debt.',
  });

export const badDebtAmountInvalid = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_AMOUNT_INVALID,
    message: 'The amount must be above zero and at most the open amount.',
  });

export const badDebtDateInvalid = () =>
  new BadRequestException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_DATE_INVALID,
    message:
      'The date must not be before the invoice date or lie in the future.',
  });

export const badDebtPaymentPending = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_PAYMENT_PENDING,
    message: 'A payment of this invoice is still open.',
  });

export const badDebtAlreadyReversed = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_ALREADY_REVERSED,
    message: 'This write-off was already taken back.',
  });

export const badDebtHasRecovery = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_HAS_RECOVERY,
    message:
      'Money already came in on this write-off. Reverse that payment first.',
  });

export const badDebtNotFound = () =>
  new NotFoundException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_NOT_FOUND,
    message: 'Write-off not found.',
  });

export const badDebtRequestMismatch = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_REQUEST_MISMATCH,
    message:
      'This request was already recorded with other values. Reload the invoice.',
  });

export const badDebtFeeInvalid = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_FEE_INVALID,
    message: 'The fee is above the open dunning fees of this invoice.',
  });

export const badDebtPaymentBeforeWriteOff = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_PAYMENT_BEFORE_WRITE_OFF,
    message:
      'The payment is dated before the receivable became uncollectable. Take the write-off back first.',
  });

export const badDebtNewerRecoveryFirst = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_NEWER_RECOVERY_FIRST,
    message:
      'A later payment or write-off was recorded on this receivable. Take that one back first.',
  });

export const badDebtRecoveryCredited = () =>
  new ConflictException({
    code: BAD_DEBT_ERROR_CODES.BAD_DEBT_RECOVERY_CREDITED,
    message:
      'A credit note was issued after this payment. Cancel the credit note first.',
  });
