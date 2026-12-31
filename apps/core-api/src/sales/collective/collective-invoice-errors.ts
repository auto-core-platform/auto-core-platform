import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

/** The deliveries, their amounts or the recipient are not what the user saw. */
export function collectivePreviewStale(): ConflictException {
  return new ConflictException({
    code: 'COLLECTIVE_PREVIEW_STALE',
    message: 'The deliveries have changed. Please check the preview again.',
  });
}

/** AUT-4541: billed again, or never released by this credit note. */
export function collectiveRecipientNotChangeable(): ConflictException {
  return new ConflictException({
    code: 'COLLECTIVE_RECIPIENT_NOT_CHANGEABLE',
    message: 'These deliveries are no longer open.',
  });
}

export function collectiveRecipientNotAllowed(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'COLLECTIVE_RECIPIENT_NOT_ALLOWED',
    message: 'A collective invoice is not possible for this customer.',
  });
}

export function collectiveInvoiceConcurrent(): ConflictException {
  return new ConflictException({
    code: 'COLLECTIVE_INVOICE_CONCURRENT',
    message:
      'Someone else is working on these deliveries right now. Please send again.',
  });
}
