import { AUDIT_OMITTED_MARKER } from '../audit/audit-field-policy.js';
import { maskBic, maskIban } from './vendor-bank.js';

/**
 * Master data history of a vendor, read from its audit rows (AUT-3726). Values are shown only for the fields the
 * audit field policy keeps (IBAN and BIC masked); for the others the entry names the field that changed.
 */

/** History field per vendor column. The four address columns are one field. */
const FIELD_BY_COLUMN = {
  iban: 'iban',
  bic: 'bic',
  account_number: 'accountNumber',
  own_customer_number: 'ownCustomerNumber',
  payment_term_days: 'paymentTermDays',
  skonto_days: 'skontoDays',
  skonto_percent: 'skontoPercent',
  default_cost_type: 'defaultCostType',
  is_active: 'isActive',
  address_street: 'address',
  address_zip: 'address',
  address_city: 'address',
  address_country: 'address',
  vat_id: 'vatId',
  name: 'name',
  email: 'email',
  phone: 'phone',
  contacts: 'contacts',
} as const;

export type VendorHistoryField =
  (typeof FIELD_BY_COLUMN)[keyof typeof FIELD_BY_COLUMN];

export const VENDOR_HISTORY_FIELDS: VendorHistoryField[] = [
  ...new Set(Object.values(FIELD_BY_COLUMN)),
];

const VALUE_FIELDS: ReadonlySet<VendorHistoryField> = new Set([
  'iban',
  'bic',
  'accountNumber',
  'ownCustomerNumber',
  'paymentTermDays',
  'skontoDays',
  'skontoPercent',
  'isActive',
]);

export type VendorHistoryChange = {
  field: VendorHistoryField;
  /** False: the log keeps only that the field changed. */
  hasValues: boolean;
  oldValue: string | null;
  newValue: string | null;
};

export type VendorBankConfirmationView = {
  contactName: string;
  confirmedOn: string;
};

export type VendorHistoryEntry = {
  action: 'CREATE' | 'UPDATE';
  actorName: string | null;
  actorEmail: string | null;
  occurredAt: Date;
  changes: VendorHistoryChange[];
  /** Phone confirmation of an IBAN change (AUT-3702). */
  confirmation: VendorBankConfirmationView | null;
};

export type VendorHistoryRow = {
  action: string;
  before: unknown;
  after: unknown;
  changed_fields: unknown;
  actor_user_id: string | null;
  occurred_at: Date;
};

type Actor = { name: string | null; email: string };

function read(snapshot: unknown, column: string): unknown {
  if (typeof snapshot !== 'object' || snapshot === null) return undefined;
  return (snapshot as Record<string, unknown>)[column];
}

function toText(column: string, value: unknown): string | null {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value !== 'string' || value === '') return null;
  // Masked again on the way out, so a raw value in an old row never reaches the screen.
  if (column === 'iban') return maskIban(value);
  if (column === 'bic') return maskBic(value);
  return value;
}

function toChange(
  row: VendorHistoryRow,
  column: keyof typeof FIELD_BY_COLUMN,
): VendorHistoryChange {
  const field = FIELD_BY_COLUMN[column];
  const before = read(row.before, column);
  const after = read(row.after, column);
  const hasValues =
    VALUE_FIELDS.has(field) &&
    before !== AUDIT_OMITTED_MARKER &&
    after !== AUDIT_OMITTED_MARKER;
  return {
    field,
    hasValues,
    oldValue: hasValues ? toText(column, before) : null,
    newValue: hasValues ? toText(column, after) : null,
  };
}

/** A creation names the bank details it set; an update every master data column it changed. */
function changedColumns(
  row: VendorHistoryRow,
): (keyof typeof FIELD_BY_COLUMN)[] {
  if (row.action === 'CREATE') {
    return (['iban', 'bic'] as const).filter((column) =>
      toText(column, read(row.after, column)),
    );
  }
  const changed: unknown[] = Array.isArray(row.changed_fields)
    ? row.changed_fields
    : [];
  return (
    Object.keys(FIELD_BY_COLUMN) as (keyof typeof FIELD_BY_COLUMN)[]
  ).filter((column) => changed.includes(column));
}

function toChanges(row: VendorHistoryRow): VendorHistoryChange[] {
  const byField = new Map<VendorHistoryField, VendorHistoryChange>();
  for (const column of changedColumns(row)) {
    const change = toChange(row, column);
    byField.set(change.field, change);
  }
  return [...byField.values()];
}

function confirmationId(row: VendorHistoryRow): string | null {
  const id = read(row.after, 'bank_confirmation_id');
  return typeof id === 'string' && id !== '' ? id : null;
}

/** Confirmation ids named by the audited rows. */
export function bankConfirmationIds(rows: VendorHistoryRow[]): string[] {
  return rows.map(confirmationId).filter((id): id is string => id !== null);
}

function actorView(row: VendorHistoryRow, actors: ReadonlyMap<string, Actor>) {
  const actor = row.actor_user_id ? actors.get(row.actor_user_id) : undefined;
  return {
    actorName: actor?.name ?? null,
    actorEmail: actor?.email ?? null,
  };
}

/** The phone confirmation belongs to an entry that changes the IBAN. */
function confirmationOf(
  row: VendorHistoryRow,
  changes: VendorHistoryChange[],
  confirmationById: ReadonlyMap<string, VendorBankConfirmationView>,
): VendorBankConfirmationView | null {
  if (!changes.some((change) => change.field === 'iban')) return null;
  const id = confirmationId(row);
  return (id && confirmationById.get(id)) || null;
}

/** One entry per creation and per update that changed master data, in the order of the rows. */
export function toVendorHistory(
  rows: VendorHistoryRow[],
  actors: ReadonlyMap<string, Actor> = new Map(),
  confirmationById: ReadonlyMap<string, VendorBankConfirmationView> = new Map(),
): VendorHistoryEntry[] {
  const entries: VendorHistoryEntry[] = [];
  for (const row of rows) {
    const action = row.action === 'CREATE' ? 'CREATE' : 'UPDATE';
    const changes = toChanges(row);
    if (action === 'UPDATE' && changes.length === 0) continue;
    entries.push({
      action,
      ...actorView(row, actors),
      occurredAt: row.occurred_at,
      changes,
      confirmation: confirmationOf(row, changes, confirmationById),
    });
  }
  return entries;
}
