import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

export const returnNotFound = () =>
  new NotFoundException({
    code: 'SUPPLIER_RETURN_NOT_FOUND',
    message: 'Return not found.',
  });

export const returnStateInvalid = () =>
  new ConflictException({
    code: 'SUPPLIER_RETURN_STATE_INVALID',
    message: 'Not possible for this return any more. Please reload.',
  });

export const returnInvalid = (code: ReturnErrorCode) =>
  new UnprocessableEntityException({ code, message: MESSAGES[code] });

const MESSAGES = {
  SUPPLIER_RETURN_QUANTITY_INVALID: 'The quantity does not fit.',
  SUPPLIER_RETURN_STOCK_SHORT: 'Not enough free stock for this return.',
  SUPPLIER_RETURN_NOTHING_TO_SEND: 'Nothing is approved for sending.',
  SUPPLIER_RETURN_REASON_REQUIRED: 'Please state the reason.',
  SUPPLIER_RETURN_CREDIT_INVALID: 'The credit note does not fit this return.',
  SUPPLIER_RETURN_NOT_STOCKABLE:
    'This part is not in the catalog, so it cannot go into stock.',
  SUPPLIER_RETURN_EMAIL_MISSING: 'The supplier has no valid e-mail address.',
  SUPPLIER_RETURN_PORTAL_REFERENCE_REQUIRED:
    'Enter the number from the portal.',
} as const;

export type ReturnErrorCode = keyof typeof MESSAGES;
