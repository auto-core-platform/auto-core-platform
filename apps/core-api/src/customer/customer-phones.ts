import { CustomerPhoneKind, type Prisma } from '@prisma/client';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { normalizeMatchPhone } from './customer-match.util.js';
import { customerNotFound } from './customer-not-found.js';
import { normalizePhone } from './customer-phone.util.js';

/**
 * AUT-4905: the phone numbers of a customer. `phone` is the preferred number, `further_phones` holds the others.
 * Every write of an existing customer's numbers goes through this file, so list, search key and `phone` fit together.
 */
export const CUSTOMER_PHONE_LIMIT = 5;

export type CustomerPhone = {
  phone: string;
  kind: CustomerPhoneKind | null;
  note: string | null;
};

export const CUSTOMER_PHONES_SELECT = {
  phone: true,
  phone_kind: true,
  phone_note: true,
  further_phones: true,
} as const;

/** For `omit`: the columns are hidden by default in PrismaService. */
export const REVEAL_CUSTOMER_PHONES = {
  phone_kind: false,
  phone_note: false,
  further_phones: false,
  further_phone_digits: false,
} as const;

export type StoredCustomerPhones = {
  phone: string | null;
  phone_kind: CustomerPhoneKind | null;
  phone_note: string | null;
  further_phones: unknown;
};

export type CustomerPhoneColumns = {
  phone: string | null;
  phone_digits: string | null;
  phone_kind: CustomerPhoneKind | null;
  phone_note: string | null;
  further_phones: CustomerPhone[];
  further_phone_digits: string | null;
};

const KINDS: readonly unknown[] = Object.values(CustomerPhoneKind);

const isKind = (value: unknown): value is CustomerPhoneKind =>
  KINDS.includes(value);

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/** One entry with a fixed key order; null without a number. */
function toEntry(value: unknown): CustomerPhone | null {
  if (value === null || typeof value !== 'object') return null;
  const { phone, kind, note } = value as Record<string, unknown>;
  const number = text(phone);
  return number
    ? {
        phone: number,
        kind: isKind(kind) ? kind : null,
        note: text(note) || null,
      }
    : null;
}

/** Canonical entries (jsonb keeps no key order); drops malformed ones. Read-only use. */
export function readFurtherPhones(value: unknown): CustomerPhone[] {
  return Array.isArray(value)
    ? value.map(toEntry).filter((entry) => entry !== null)
    : [];
}

/** For answers: no key when the column was not loaded, so "not loaded" never reads as "none". */
export function furtherPhonesField(row: { further_phones?: unknown }): {
  further_phones?: CustomerPhone[];
} {
  return row.further_phones === undefined
    ? {}
    : { further_phones: readFurtherPhones(row.further_phones) };
}

/** The row with its further numbers in canonical form; unchanged where they were not loaded. */
export function withCanonicalPhones<T extends { further_phones?: unknown }>(
  row: T,
): T & { further_phones?: CustomerPhone[] } {
  return { ...row, ...furtherPhonesField(row) };
}

/** Preferred number first; empty without numbers. */
export function customerPhones(row: StoredCustomerPhones): CustomerPhone[] {
  if (row.further_phones === undefined) {
    throw new Error('further_phones was not loaded for this customer');
  }
  const preferred = toEntry({
    phone: row.phone,
    kind: row.phone_kind,
    note: row.phone_note,
  });
  const further = readFurtherPhones(row.further_phones);
  return preferred ? [preferred, ...further] : further;
}

/** Same number in any spelling; values without a key compare by text. A blank value is never the same. */
export function isSamePhone(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = normalizeMatchPhone(a);
  const right = normalizeMatchPhone(b);
  if (left || right) return left === right;
  return text(a) !== '' && text(a) === text(b);
}

/** The stored spelling of this number, preferred or further; null when the customer does not have it. */
export function findStoredPhone(
  row: { phone: string | null; further_phones?: unknown },
  phone: string | null | undefined,
): string | null {
  const stored = [
    row.phone,
    ...readFurtherPhones(row.further_phones).map((entry) => entry.phone),
  ];
  return stored.find((value) => isSamePhone(value, phone)) ?? null;
}

/** " 0664123 0316555 ": a space before and after each key allows exact and prefix search. */
function searchKey(phones: CustomerPhone[]): string | null {
  const keys = phones
    .map((entry) => normalizePhone(entry.phone))
    .filter((key) => key !== null);
  return keys.length > 0 ? ` ${keys.join(' ')} ` : null;
}

/** All phone columns; the first entry becomes the preferred number. */
export function toPhoneColumns(list: CustomerPhone[]): CustomerPhoneColumns {
  const [preferred, ...further] = readFurtherPhones(list);
  return {
    phone: preferred?.phone ?? null,
    phone_digits: normalizePhone(preferred?.phone),
    phone_kind: preferred?.kind ?? null,
    phone_note: preferred?.note ?? null,
    further_phones: further,
    further_phone_digits: searchKey(further),
  };
}

/** The next list for a writer that knows only the preferred number. */
export function withPreferredPhone(
  stored: CustomerPhone[],
  phone: string | null,
): CustomerPhone[] {
  const number = text(phone);
  if (!number) return stored.slice(1);
  const known = stored.findIndex((entry) => isSamePhone(entry.phone, number));
  if (known < 0) {
    return [{ phone: number, kind: null, note: null }, ...stored.slice(1)];
  }
  const next = [...stored];
  next[known] = stored[0];
  next[0] = { ...stored[known], phone: number };
  return next;
}

/** Each number once: the first entry stays, an empty kind or note is filled from the later one. */
export function dedupePhones<T extends CustomerPhone>(list: T[]): T[] {
  const result: T[] = [];
  for (const entry of list) {
    const index = result.findIndex((kept) =>
      isSamePhone(kept.phone, entry.phone),
    );
    if (index < 0) {
      result.push(entry);
      continue;
    }
    const kept = result[index];
    result[index] = {
      ...kept,
      kind: kept.kind ?? entry.kind,
      note: kept.note ?? entry.note,
    };
  }
  return result;
}

/** The row without the columns that are hidden by default, for answers of a write that revealed them. */
export function withoutHiddenPhoneColumns<T extends object>(row: T): T {
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => !(key in REVEAL_CUSTOMER_PHONES)),
  ) as T;
}

/** The phone columns after a change of the preferred number. An emptied last number keeps the written value. */
export function preferredPhoneColumns(
  stored: StoredCustomerPhones,
  phone: string | null,
): CustomerPhoneColumns {
  const next = withPreferredPhone(customerPhones(stored), phone);
  const columns = toPhoneColumns(next);
  return next.length > 0 ? columns : { ...columns, phone };
}

/**
 * Locks the customer row, reads it again and returns the columns to write. FOR NO KEY UPDATE is the lock a plain
 * update takes: it does not block new orders or vehicles of the customer.
 */
export async function lockedPreferredPhoneColumns(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  phone: string | null,
): Promise<CustomerPhoneColumns> {
  await lockSingleTenantTableRow(
    tx,
    'customers',
    tenantId,
    customerId,
    'FOR NO KEY UPDATE',
  );
  const stored = await tx.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
    select: CUSTOMER_PHONES_SELECT,
  });
  if (!stored) {
    throw customerNotFound();
  }
  return preferredPhoneColumns(stored, phone);
}
