import { ConflictException } from '@nestjs/common';
import type { ConfirmCode } from './supplier-e-invoice-relations.js';

export const alreadyUsed = () =>
  new ConflictException({
    code: 'SUPPLIER_E_INVOICE_ALREADY_USED',
    message: 'This e-invoice is already linked to a bill.',
  });

export const notDraftable = () =>
  new ConflictException({
    code: 'SUPPLIER_E_INVOICE_NOT_DRAFTABLE',
    message: 'This e-invoice cannot be used for a purchase bill.',
  });

export const billMismatch = () =>
  new ConflictException({
    code: 'SUPPLIER_E_INVOICE_BILL_MISMATCH',
    message: 'The e-invoice does not match this bill.',
  });

export const siteCountry = () =>
  new ConflictException({
    code: 'SUPPLIER_E_INVOICE_SITE_COUNTRY',
    message: 'Switch to a site in the country of the receiving company.',
  });

/** The audit log keeps `required`: exactly what the person had to confirm. */
export function assertConfirmed(
  required: readonly ConfirmCode[],
  confirmed: readonly ConfirmCode[],
): void {
  const missing = required.filter((code) => !confirmed.includes(code));
  if (missing.length === 0) return;
  throw new ConflictException({
    code: 'SUPPLIER_E_INVOICE_CONFIRMATION_REQUIRED',
    message: 'Confirm the warnings about this e-invoice first.',
    confirmations: missing.join(','),
  });
}
