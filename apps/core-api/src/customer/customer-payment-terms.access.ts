import { ForbiddenException } from '@nestjs/common';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';

type PaymentTerms = {
  payment_terms_days?: number | null;
  payment_terms_text?: string | null;
  payment_mode?: string | null;
  credit_limit?: unknown;
  parts_discount_percent?: unknown;
};

const daysOf = (terms: PaymentTerms) => terms.payment_terms_days ?? null;
/**
 * NULL (customers from before AUT-4520) is on account, so sending that back is no change. A create has no stored
 * value (undefined): naming any mode there is a grant of its own.
 */
const modeOf = (terms: PaymentTerms) =>
  terms.payment_mode === null ? 'ON_ACCOUNT' : terms.payment_mode;
const limitOf = (terms: PaymentTerms) =>
  terms.credit_limit === null || terms.credit_limit === undefined
    ? null
    : Number(terms.credit_limit);
const discountOf = (terms: PaymentTerms) =>
  Number(terms.parts_discount_percent ?? 0);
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
  delete rest.payment_mode;
  delete rest.credit_limit;
  delete rest.parts_discount_percent;
  return rest;
}

/**
 * AUT-4520: setting own days without naming how the customer pays means "auf Rechnung", as on a create.
 * Otherwise the days would be stored on a "sofort" customer and have no effect.
 * Not for an editor that sends `expected_values` (AUT-4447): it names the mode itself and leaves it out only so that
 * another person's choice stays; an implied one would not be conflict-checked.
 */
export function withImpliedPaymentMode<
  T extends PaymentTerms & { expected_values?: unknown },
>(write: T, stored: PaymentTerms): T {
  if (write.expected_values !== undefined) return write;
  const setsDays =
    typeof write.payment_terms_days === 'number' &&
    write.payment_terms_days !== daysOf(stored);
  if (!setsDays || write.payment_mode !== undefined) return write;
  return { ...write, payment_mode: 'ON_ACCOUNT' };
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
  const changesMode =
    write.payment_mode !== undefined && modeOf(write) !== modeOf(stored);
  const changesLimit =
    write.credit_limit !== undefined && limitOf(write) !== limitOf(stored);
  const changesDiscount =
    write.parts_discount_percent !== undefined &&
    discountOf(write) !== discountOf(stored);
  const changes = [
    changesDays,
    changesText,
    changesMode,
    changesLimit,
    changesDiscount,
  ];
  if (!changes.includes(true)) return;
  if (!canChangeCustomerPaymentTerms(role)) {
    throw new ForbiddenException({
      code: 'CUSTOMER_PAYMENT_TERMS_FORBIDDEN',
      message:
        'Only accounting or administrators can change payment terms and discounts.',
    });
  }
}
