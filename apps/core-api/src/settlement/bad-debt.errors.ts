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
