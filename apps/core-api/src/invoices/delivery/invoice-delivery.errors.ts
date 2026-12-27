import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

export const invoiceDeliveryNotIssued = () =>
  new ConflictException({
    code: 'INVOICE_DELIVERY_NOT_ISSUED',
    message: 'Only an issued invoice can be sent.',
  });

export const invoiceDeliveryKeyRequired = () =>
  new BadRequestException({
    code: 'INVOICE_DELIVERY_KEY_REQUIRED',
    message: 'Send the Idempotency-Key header.',
  });

export const invoiceDeliveryRecipientInvalid = () =>
  new BadRequestException({
    code: 'INVOICE_DELIVERY_RECIPIENT_INVALID',
    message: 'The recipient e-mail address is missing or invalid.',
  });

export const invoiceDeliveryEInvoice = () =>
  new ConflictException({
    code: 'INVOICE_DELIVERY_E_INVOICE',
    message: 'This invoice is delivered as an e-invoice.',
  });

export const invoiceDeliveryInProgress = () =>
  new ConflictException({
    code: 'INVOICE_DELIVERY_IN_PROGRESS',
    message: 'This invoice is being sent.',
  });

export const invoiceDeliveryNotDelivered = () =>
  new UnprocessableEntityException({
    code: 'INVOICE_DELIVERY_NOT_DELIVERED',
    message: 'The e-mail could not be delivered.',
  });

export const invoiceDeliveryUnconfirmed = () =>
  new ConflictException({
    code: 'INVOICE_DELIVERY_UNCONFIRMED',
    message: 'It is unknown whether the e-mail left.',
  });
