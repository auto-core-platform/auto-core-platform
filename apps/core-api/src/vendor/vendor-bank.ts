import { BadRequestException } from '@nestjs/common';
import {
  isValidBic,
  isValidIban,
} from '../site/legal-entity-seller.validation.js';

export const VENDOR_BANK_ERROR_CODES = {
  VALIDATION_FAILED: 'VENDOR_VALIDATION_FAILED',
  IBAN_INVALID: 'VENDOR_IBAN_INVALID',
  BIC_INVALID: 'VENDOR_BIC_INVALID',
  CONFIRMATION_REQUIRED: 'VENDOR_BANK_CONFIRMATION_REQUIRED',
} as const;

export type VendorBankInput = {
  iban?: string | null;
  bic?: string | null;
};

export type VendorBankData = { iban?: string | null; bic?: string | null };

/** Whitespace is dropped and letters are upper-cased; empty input clears the value. */
function compact(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.replace(/\s+/g, '').toUpperCase();
  return normalized.length === 0 ? null : normalized;
}

/**
 * Normalizes the bank fields that were sent and rejects invalid ones with a field issue per field.
 * Fields that were not sent stay out of the result, so an update leaves them untouched.
 */
export function normalizeVendorBank(input: VendorBankInput): VendorBankData {
  const data: VendorBankData = {};
  const issues: { field: 'iban' | 'bic'; code: string }[] = [];
  if (input.iban !== undefined) {
    data.iban = compact(input.iban);
    if (data.iban !== null && !isValidIban(data.iban)) {
      issues.push({
        field: 'iban',
        code: VENDOR_BANK_ERROR_CODES.IBAN_INVALID,
      });
    }
  }
  if (input.bic !== undefined) {
    data.bic = compact(input.bic);
    if (data.bic !== null && !isValidBic(data.bic)) {
      issues.push({ field: 'bic', code: VENDOR_BANK_ERROR_CODES.BIC_INVALID });
    }
  }
  if (issues.length > 0) {
    throw new BadRequestException({
      code: VENDOR_BANK_ERROR_CODES.VALIDATION_FAILED,
      message: 'The vendor bank details are invalid.',
      field_issues: issues,
    });
  }
  return data;
}

/** Keeps the country and check digits plus the last four characters: AT61 **** **** 1234. */
export function maskIban(iban: string): string {
  if (iban.length <= 8) return '****';
  return `${iban.slice(0, 4)}${'*'.repeat(iban.length - 8)}${iban.slice(-4)}`;
}

/** Keeps the bank code (first four letters): BKAU****. */
export function maskBic(bic: string): string {
  return bic.length <= 4
    ? '****'
    : `${bic.slice(0, 4)}${'*'.repeat(bic.length - 4)}`;
}

export type VendorBankChange = {
  field: 'iban' | 'bic';
  oldValue: string | null;
  newValue: string | null;
  actorEmail: string | null;
  occurredAt: Date;
  /** Phone confirmation of an IBAN change (AUT-3702). */
  confirmation: VendorBankConfirmationView | null;
};

export type VendorBankConfirmationView = {
  contactName: string;
  confirmedOn: string;
};

type AuditRow = {
  before: unknown;
  after: unknown;
  actor_user_id: string | null;
  occurred_at: Date;
};

function readString(snapshot: unknown, key: string): string | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null;
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

const MASKERS = { iban: maskIban, bic: maskBic } as const;

/** Confirmation ids named by the audited rows. */
export function bankConfirmationIds(rows: AuditRow[]): string[] {
  return rows
    .map((row) => readString(row.after, 'bank_confirmation_id'))
    .filter((id): id is string => id !== null);
}

/** Only IBAN changes are confirmed by phone. */
function confirmationOf(
  field: 'iban' | 'bic',
  row: AuditRow,
  confirmationById: ReadonlyMap<string, VendorBankConfirmationView>,
): VendorBankConfirmationView | null {
  if (field !== 'iban') return null;
  const id = readString(row.after, 'bank_confirmation_id');
  return (id && confirmationById.get(id)) || null;
}

/** One entry per changed bank field of the audited vendor updates. Values are masked. */
export function toVendorBankChanges(
  rows: AuditRow[],
  emailByUid: ReadonlyMap<string, string> = new Map(),
  confirmationById: ReadonlyMap<string, VendorBankConfirmationView> = new Map(),
): VendorBankChange[] {
  const changes: VendorBankChange[] = [];
  for (const row of rows) {
    for (const field of ['iban', 'bic'] as const) {
      const before = readString(row.before, field);
      const after = readString(row.after, field);
      if (before === after) continue;
      const mask = MASKERS[field];
      changes.push({
        field,
        oldValue: before === null ? null : mask(before),
        newValue: after === null ? null : mask(after),
        actorEmail:
          (row.actor_user_id && emailByUid.get(row.actor_user_id)) || null,
        occurredAt: row.occurred_at,
        confirmation: confirmationOf(field, row, confirmationById),
      });
    }
  }
  return changes;
}
