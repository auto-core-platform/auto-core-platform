import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';

/** AUT-4909: error codes of the repair order (Reparaturauftrag). */
export const REPAIR_ORDER_ERROR_CODES = {
  REQUIRED: 'WORKSHOP_REPAIR_ORDER_REQUIRED',
  CONTENT_CHANGED: 'WORKSHOP_REPAIR_ORDER_CONTENT_CHANGED',
  INTERNAL: 'WORKSHOP_REPAIR_ORDER_INTERNAL',
  CANCELLED: 'WORKSHOP_REPAIR_ORDER_CANCELLED',
  NO_LINES: 'WORKSHOP_REPAIR_ORDER_NO_LINES',
  LIMIT_REQUIRED: 'WORKSHOP_REPAIR_ORDER_LIMIT_REQUIRED',
  ALREADY_SIGNED: 'WORKSHOP_REPAIR_ORDER_ALREADY_SIGNED',
  SIGNATURE_INVALID: 'WORKSHOP_REPAIR_ORDER_SIGNATURE_INVALID',
  SCAN_TYPE: 'WORKSHOP_REPAIR_ORDER_SCAN_TYPE',
  FORBIDDEN: 'WORKSHOP_REPAIR_ORDER_FORBIDDEN',
  TERMS_CONFLICT: 'WORKSHOP_REPAIR_ORDER_TERMS_CONFLICT',
} as const;

export const repairOrderRequiredException = () =>
  new ConflictException({
    code: REPAIR_ORDER_ERROR_CODES.REQUIRED,
    message:
      'Work starts only with a signed repair order, or with a recorded reason to continue without it.',
  });

export const repairOrderContentChangedException = () =>
  new ConflictException({
    code: REPAIR_ORDER_ERROR_CODES.CONTENT_CHANGED,
    message: 'The order changed. Check the content and sign again.',
  });

export const repairOrderInternalException = () =>
  new UnprocessableEntityException({
    code: REPAIR_ORDER_ERROR_CODES.INTERNAL,
    message: 'Internal orders have no repair order.',
  });

export const repairOrderCancelledException = () =>
  new ConflictException({
    code: REPAIR_ORDER_ERROR_CODES.CANCELLED,
    message: 'A cancelled order takes no repair order.',
  });

export const repairOrderNoLinesException = () =>
  new UnprocessableEntityException({
    code: REPAIR_ORDER_ERROR_CODES.NO_LINES,
    message: 'The order has no lines with a price.',
  });

export const repairOrderLimitRequiredException = () =>
  new UnprocessableEntityException({
    code: REPAIR_ORDER_ERROR_CODES.LIMIT_REQUIRED,
    message: 'An upper limit above zero is required.',
  });

export const repairOrderAlreadySignedException = () =>
  new ConflictException({
    code: REPAIR_ORDER_ERROR_CODES.ALREADY_SIGNED,
    message: 'This repair order is already signed.',
  });

export const repairOrderSignatureInvalidException = () =>
  new BadRequestException({
    code: REPAIR_ORDER_ERROR_CODES.SIGNATURE_INVALID,
    message: 'The signature image is not valid.',
  });

export const repairOrderForbiddenException = () =>
  new ForbiddenException({
    code: REPAIR_ORDER_ERROR_CODES.FORBIDDEN,
    message: 'The repair order shows customer data you may not read.',
  });
