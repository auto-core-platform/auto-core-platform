import { BadRequestException } from '@nestjs/common';
import { paymentTermsProblem } from '../vendor/vendor-payment-terms.js';
import { assertVendorTaxIdentityAfterUpdate } from '../vendor/vendor-tax-identity.validation.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportRowIssue } from './import.types.js';
import type { VendorContact } from './vendor-import.fields.js';

const MAX_CONTACTS = 50;

/** Stored values that an imported row is checked and merged against. */
export type StoredVendorValues = {
  address_country?: string | null;
  vat_id?: string | null;
  iban?: string | null;
  payment_term_days?: number | null;
  skonto_days?: number | null;
  skonto_percent?: number | null;
};

type IncomingVendorValues = Omit<StoredVendorValues, 'iban'>;

/** The value an import writes over a stored one; undefined keeps the stored value. */
function written<T>(
  stored: T | null | undefined,
  value: T | null | undefined,
  fillEmptyOnly: boolean,
): T | undefined {
  if (value === null || value === undefined) return undefined;
  if (fillEmptyOnly && stored !== null && stored !== undefined) {
    return undefined;
  }
  return value;
}

function taxIdentityIssue(
  stored: StoredVendorValues,
  incoming: IncomingVendorValues,
  fillEmptyOnly: boolean,
): ImportRowIssue | null {
  const sent = {
    address_country: written(
      stored.address_country,
      incoming.address_country,
      fillEmptyOnly,
    ),
    vat_id: written(stored.vat_id, incoming.vat_id, fillEmptyOnly),
  };
  // Stored legacy values are not judged by a row that changes neither.
  if (sent.address_country === undefined && sent.vat_id === undefined) {
    return null;
  }
  try {
    assertVendorTaxIdentityAfterUpdate(
      {
        address_country: stored.address_country ?? null,
        vat_id: stored.vat_id ?? null,
      },
      sent,
    );
    return null;
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const { code, message } = error.getResponse() as {
      code: string;
      message: string;
    };
    return { code, message, field: 'vat_id' };
  }
}

function paymentTermsIssue(
  stored: StoredVendorValues,
  incoming: IncomingVendorValues,
  fillEmptyOnly: boolean,
): ImportRowIssue | null {
  const days = written(
    stored.payment_term_days,
    incoming.payment_term_days,
    fillEmptyOnly,
  );
  const skontoDays = written(
    stored.skonto_days,
    incoming.skonto_days,
    fillEmptyOnly,
  );
  const percent = written(
    stored.skonto_percent,
    incoming.skonto_percent,
    fillEmptyOnly,
  );
  if ([days, skontoDays, percent].every((value) => value === undefined)) {
    return null;
  }
  const problem = paymentTermsProblem({
    paymentTermDays: days ?? stored.payment_term_days,
    skontoDays: skontoDays ?? stored.skonto_days,
    skontoPercent: percent ?? stored.skonto_percent,
  });
  if (!problem) return null;
  return problem === 'INCOMPLETE'
    ? {
        code: IMPORT_ERROR_CODES.VENDOR_SKONTO_INCOMPLETE,
        message: 'Skonto days and Skonto percent must be set together',
        field: 'skonto_days',
      }
    : {
        code: IMPORT_ERROR_CODES.VENDOR_SKONTO_WINDOW_TOO_LONG,
        message: 'Skonto days must be shorter than the payment term',
        field: 'skonto_days',
      };
}

/** The record rules (VAT ID per country, Skonto) on the values the row would leave behind. */
export function vendorRecordIssues(
  stored: StoredVendorValues,
  incoming: IncomingVendorValues,
  fillEmptyOnly: boolean,
): ImportRowIssue[] {
  return [
    taxIdentityIssue(stored, incoming, fillEmptyOnly),
    paymentTermsIssue(stored, incoming, fillEmptyOnly),
  ].filter((issue): issue is ImportRowIssue => issue !== null);
}

/** A stored IBAN changes only in the record, after a phone confirmation (AUT-3702). */
export function replacesStoredIban(
  stored: StoredVendorValues | undefined,
  iban: unknown,
): boolean {
  return Boolean(stored?.iban && iban && stored.iban !== iban);
}

const contactKey = (name: unknown) =>
  typeof name === 'string' ? name.trim().toLowerCase() : '';

/**
 * The contact list after the row's contact person: the same name is completed, a new name is
 * added (with fill_empty_only only to an empty list). Null when nothing changes.
 */
export function mergeVendorContacts(
  stored: unknown,
  contact: VendorContact | null | undefined,
  fillEmptyOnly: boolean,
): VendorContact[] | null {
  if (!contact) return null;
  const list = Array.isArray(stored) ? (stored as VendorContact[]) : [];
  const index = list.findIndex(
    (entry) => contactKey(entry.name) === contactKey(contact.name),
  );
  if (index < 0) {
    const closed = fillEmptyOnly && list.length > 0;
    return closed || list.length >= MAX_CONTACTS ? null : [...list, contact];
  }
  const merged = { ...list[index] };
  let changed = false;
  for (const key of ['role', 'phone', 'email'] as const) {
    const value = written(merged[key], contact[key], fillEmptyOnly);
    if (value !== undefined && value !== merged[key]) {
      merged[key] = value;
      changed = true;
    }
  }
  return changed ? list.with(index, merged) : null;
}
