import { ConflictException, BadRequestException } from '@nestjs/common';

/** Kept as the exception message so stored agent-proposal failure texts still map to their reason code. */
export const WORKSHOP_ORDER_ALREADY_INVOICED_MESSAGE =
  'Workshop order is already invoiced';

/** AUT-2546: one answer (409, own code) for every "this order already has its invoice" gate. */
export function workshopOrderAlreadyInvoiced(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_ALREADY_INVOICED',
    message: WORKSHOP_ORDER_ALREADY_INVOICED_MESSAGE,
  });
}

/** AUT-2546: an invoice that is no longer a draft cannot be issued or changed (409, own code). */
export function invoiceNotDraft(): ConflictException {
  return new ConflictException({
    code: 'INVOICE_NOT_DRAFT',
    message: 'Only draft invoices can be issued or changed.',
  });
}

/** AUT-3323: the invoice draft was saved by someone else since the caller loaded it (409, own code). */
export function invoiceDraftStale(changedBy: string | null): ConflictException {
  return new ConflictException({
    code: 'INVOICE_DRAFT_VERSION_STALE',
    message: 'The invoice draft was changed in the meantime. Reload it.',
    ...(changedBy ? { params: { changedBy } } : {}),
  });
}

/** AUT-2546: the credit note was changed by someone else since it was loaded (409, own code). */
export function creditNoteStale(): ConflictException {
  return new ConflictException({
    code: 'CREDIT_NOTE_STALE',
    message: 'Credit note version is stale.',
  });
}

/** AUT-4049: a supplementary billing has no line that is not on an invoice already (409, own code). */
export function workshopOrderNothingNewToBill(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_NOTHING_NEW_TO_BILL',
    message: 'Every line of this order is already invoiced.',
  });
}

/** AUT-4066: the order has no line that could go on an invoice (400, own code). */
export function workshopOrderNoBillableLines(): BadRequestException {
  return new BadRequestException({
    code: 'WORKSHOP_ORDER_NO_BILLABLE_LINES',
    message:
      'Cannot create invoice because no billable workshop lines exist on tasks',
  });
}

/** AUT-3911: the dealership pays everything itself: there is nothing to invoice (400, own code). */
export function workshopOrderOnlyInternalWork(): BadRequestException {
  return new BadRequestException({
    code: 'WORKSHOP_ORDER_ONLY_INTERNAL_WORK',
    message: 'Workshop order has only internal work: no invoice is created',
  });
}

/** AUT-3911: closing without an invoice is only for an order with nothing but internal work (409, own code). */
export function workshopOrderNotOnlyInternalWork(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_NOT_ONLY_INTERNAL_WORK',
    message: 'This order has work to invoice.',
  });
}

/** AUT-4049: only an invoiced order can be reopened for a supplementary billing (409, own code). */
export function workshopOrderNotInvoiced(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ORDER_NOT_INVOICED',
    message: 'Only an invoiced workshop order can be billed additionally.',
  });
}
