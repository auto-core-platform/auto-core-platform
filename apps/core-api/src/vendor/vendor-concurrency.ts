import { ConflictException } from '@nestjs/common';
import type { Vendor } from '@prisma/client';

const VENDOR_CHANGED_CONFLICT_CODE = 'VENDOR_CHANGED_CONFLICT';

/** Request field to stored column of every field that can carry a precondition (AUT-3701). */
export const VENDOR_GUARDED_COLUMNS = {
  iban: 'iban',
  bic: 'bic',
  addressStreet: 'address_street',
  addressZip: 'address_zip',
  addressCity: 'address_city',
  addressCountry: 'address_country',
  vatId: 'vat_id',
  email: 'email',
  phone: 'phone',
  contacts: 'contacts',
  deliveryLeadDays: 'delivery_lead_days',
  orderCutoffTime: 'order_cutoff_time',
  orderPortalUrl: 'order_portal_url',
  extraAddresses: 'extra_addresses',
} as const;

export type VendorGuardedField = keyof typeof VENDOR_GUARDED_COLUMNS;

const GUARDED_FIELDS = Object.keys(
  VENDOR_GUARDED_COLUMNS,
) as VendorGuardedField[];

type ContactValue = {
  name?: unknown;
  role?: unknown;
  phone?: unknown;
  email?: unknown;
};

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function compact(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, '').toUpperCase()
    : '';
}

function contactList(value: unknown): string {
  const rows = Array.isArray(value) ? (value as ContactValue[]) : [];
  return JSON.stringify(
    rows.map((row) => [
      text(row.name),
      text(row.role),
      text(row.phone),
      text(row.email),
    ]),
  );
}

function addressList(value: unknown): string {
  const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  return JSON.stringify(
    rows.map((row) =>
      ['kind', 'label', 'street', 'zip', 'city', 'country'].map((key) =>
        text(row[key]),
      ),
    ),
  );
}

const CANONICAL: Partial<
  Record<VendorGuardedField, (value: unknown) => string>
> = {
  iban: compact,
  bic: compact,
  vatId: compact,
  addressCountry: (value) => text(value).toUpperCase(),
  contacts: contactList,
  deliveryLeadDays: (value) => (typeof value === 'number' ? String(value) : ''),
  extraAddresses: addressList,
};

function canonical(field: VendorGuardedField, value: unknown): string {
  return (CANONICAL[field] ?? text)(value);
}

/**
 * Fields somebody else changed since the client read them: the stored value differs from the expected one
 * and from the value to be written. Only fields that are both sent and expected are checked.
 */
export function findVendorConflicts(
  stored: Vendor,
  data: Partial<Record<VendorGuardedField, unknown>>,
  expected: Partial<Record<VendorGuardedField, unknown>>,
): VendorGuardedField[] {
  return GUARDED_FIELDS.filter((field) => {
    if (data[field] === undefined || expected[field] === undefined) {
      return false;
    }
    const current = canonical(field, stored[VENDOR_GUARDED_COLUMNS[field]]);
    return (
      current !== canonical(field, expected[field]) &&
      current !== canonical(field, data[field])
    );
  });
}

/** 409 naming who changed the fields; `changedBy` is empty when the audit log knows no e-mail. */
export function vendorChangedConflict(
  fields: VendorGuardedField[],
  changedBy: string | null,
): ConflictException {
  return new ConflictException({
    code: VENDOR_CHANGED_CONFLICT_CODE,
    message: 'The vendor was changed by someone else in the meantime.',
    fields: fields.join(','),
    changedBy: changedBy ?? '',
  });
}

/** Prisma "record to update not found": the row changed between read and guarded write. */
export function isStaleWrite(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2025'
  );
}
