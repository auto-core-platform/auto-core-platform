import { ConflictException } from '@nestjs/common';

/** The deliveries, their amounts or the recipient are not what the user saw. */
export function collectivePreviewStale(): ConflictException {
  return new ConflictException({
    code: 'COLLECTIVE_PREVIEW_STALE',
    message: 'The deliveries have changed. Please check the preview again.',
  });
}

export function collectiveInvoiceConcurrent(): ConflictException {
  return new ConflictException({
    code: 'COLLECTIVE_INVOICE_CONCURRENT',
    message:
      'Someone else is working on these deliveries right now. Please send again.',
  });
}
