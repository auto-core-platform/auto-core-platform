import { ForbiddenException } from '@nestjs/common';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';

type PaymentTerms = {
  payment_terms_days?: number | null;
  payment_terms_text?: string | null;
};

const daysOf = (terms: PaymentTerms) => terms.payment_terms_days ?? null;
const textOf = (terms: PaymentTerms) =>
  terms.payment_terms_text?.trim() || null;

export const canChangeCustomerPaymentTerms = (role?: string | null) =>
  legacyAccessOfRole(role).permissions.has('customer.payment_terms.update');

/**
 * Without the permission the write carries no terms at all: values sent back unchanged must not
 * overwrite what accounting saved meanwhile.
 */
export function withoutUnpermittedPaymentTerms<T extends PaymentTerms>(
  write: T,
  role?: string | null,
): T {
  if (canChangeCustomerPaymentTerms(role)) return write;
  const rest = { ...write };
  delete rest.payment_terms_days;
  delete rest.payment_terms_text;
  return rest;
}

/**
 * AUT-2827: payment terms decide the due date of the next invoice, so changing them needs its own permission.
 * An edit that sends the stored values back unchanged passes; `stored` is `{}` on create.
 */
export function assertCanChangeCustomerPaymentTerms(
  write: PaymentTerms,
  stored: PaymentTerms,
  role?: string | null,
): void {
  const changesDays =
    write.payment_terms_days !== undefined && daysOf(write) !== daysOf(stored);
  const changesText =
    write.payment_terms_text !== undefined && textOf(write) !== textOf(stored);
  if (!changesDays && !changesText) return;
  if (!canChangeCustomerPaymentTerms(role)) {
    throw new ForbiddenException({
      code: 'CUSTOMER_PAYMENT_TERMS_FORBIDDEN',
      message: 'Only accounting or administrators can change payment terms.',
    });
  }
}
