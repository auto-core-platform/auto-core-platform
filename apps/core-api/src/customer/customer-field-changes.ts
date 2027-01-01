import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { readFurtherPhones } from './customer-phones.js';

/**
 * AUT-4447: two people editing one customer record. A save names the values its editor saw
 * (`expected_values`); the old and new values of each save are kept on the customer row for its history.
 */
export const CUSTOMER_FIELD_CONFLICT_CODE = 'CUSTOMER_FIELD_CONFLICT';

/**
 * Fields whose old and new value the history keeps. They live in `customers.field_history`, not in the audit log:
 * the log is append-only and holds no contact data (AUT-2665), while an erasure has to remove these values.
 */
const HISTORY_FIELDS = [
  'type',
  'company_name',
  'first_name',
  'last_name',
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'email',
  'contact_email_ok',
  'phone',
  'phone_kind',
  'phone_note',
  'further_phones',
  'vat_id',
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
  'preferred_language',
  'block_level',
  'block_reason',
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
  'parts_discount_percent',
  'show_parts_discount',
  'is_warranty_payer',
  'requires_order_number',
  'requires_approval',
  'counter_collective_billing',
  // Kept as the id: the name is looked up when the history is read, so an erasure of the payer covers it.
  'default_bill_to_customer_id',
] as const;

/** Older saves drop off; the history is a help for the desk, not an archive. */
const HISTORY_LIMIT = 50;

export type CustomerFieldChanges = Record<
  string,
  { from: unknown; to: unknown }
>;
type HistoryEntry = { at: string; changes: CustomerFieldChanges };
type Values = Record<string, unknown>;

const asRecord = (value: unknown): Values =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Values)
    : {};

const NUMERIC_FIELDS = new Set(['credit_limit', 'parts_discount_percent']);
const PHONE_LIST_FIELDS = new Set(['phone_numbers', 'further_phones']);

/** jsonb keeps no key order, so phone lists compare in their canonical form. No numbers is an empty value. */
function plainPhoneList(value: unknown) {
  const list = readFurtherPhones(value);
  return list.length > 0 ? list : null;
}

/** The value as the page knows it: blank is empty, a Decimal is a number, an unset payment mode is "on account". */
function plain(field: string, value: unknown): unknown {
  if (field === 'payment_mode' && (value ?? null) === null) return 'ON_ACCOUNT';
  if (value === undefined || value === null || value === '') return null;
  if (PHONE_LIST_FIELDS.has(field)) return plainPhoneList(value);
  return NUMERIC_FIELDS.has(field) ? Number(value) : value;
}

const same = (field: string, left: unknown, right: unknown) =>
  JSON.stringify(plain(field, left)) === JSON.stringify(plain(field, right));

/** Fields being written that no longer hold what the editor saw, unless they already hold the new value. */
function changedMeanwhile(
  stored: Values,
  written: Values,
  expected: Values,
): string[] {
  return Object.keys(expected).filter(
    (field) =>
      written[field] !== undefined &&
      !same(field, stored[field], expected[field]) &&
      !same(field, stored[field], written[field]),
  );
}

/** Call inside the transaction that holds the row lock, so nothing changes between this check and the write. */
export function assertNoCustomerFieldConflict(
  stored: object,
  data: object,
  customFields: Values | undefined,
  expected: Values | undefined,
): void {
  if (!expected) return;
  const { custom_fields: expectedCustom, ...expectedColumns } = expected;
  const conflicts = [
    ...changedMeanwhile(stored as Values, data as Values, expectedColumns),
    ...changedMeanwhile(
      asRecord((stored as Values).custom_fields),
      customFields ?? {},
      asRecord(expectedCustom),
    ).map((key) => `custom_fields.${key}`),
  ];
  if (conflicts.length === 0) return;
  throw new ConflictException({
    code: CUSTOMER_FIELD_CONFLICT_CODE,
    message: 'Changed by someone else in the meantime.',
  });
}

const readHistory = (history: unknown): HistoryEntry[] =>
  Array.isArray(history) ? (history as HistoryEntry[]) : [];

/**
 * The columns that record this write. `updatedAt` is set explicitly: the audit row of the same write carries it,
 * which is how the customer history puts the values on the right entry.
 */
export function customerHistoryWrite(
  stored: object,
  data: object,
): { updatedAt?: Date; field_history?: Prisma.InputJsonValue } {
  const before = stored as Values;
  const after = data as Values;
  const changes: CustomerFieldChanges = {};
  for (const field of HISTORY_FIELDS) {
    if (after[field] === undefined) continue;
    if (same(field, before[field], after[field])) continue;
    changes[field] = {
      from: plain(field, before[field]),
      to: plain(field, after[field]),
    };
  }
  if (Object.keys(changes).length === 0) return {};
  const now = new Date();
  const entries = [
    ...readHistory(before.field_history),
    { at: now.toISOString(), changes },
  ].slice(-HISTORY_LIMIT);
  return {
    updatedAt: now,
    field_history: entries as unknown as Prisma.InputJsonValue,
  };
}

/** The values of the save that wrote this audit diff, if the history still holds them. */
export function customerChangesForAuditDiff(
  history: unknown,
  diff: unknown,
): CustomerFieldChanges | undefined {
  const at = asRecord(asRecord(diff).updatedAt).after;
  if (typeof at !== 'string') return undefined;
  return readHistory(history).find((entry) => entry.at === at)?.changes;
}
