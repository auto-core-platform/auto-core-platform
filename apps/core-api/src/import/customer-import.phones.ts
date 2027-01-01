import { CustomerPhoneKind } from '@prisma/client';
import {
  CUSTOMER_PHONE_LIMIT,
  isSamePhone,
  withPreferredPhone,
  type CustomerPhone,
} from '../customer/customer-phones.js';
import { cell } from './canonical-csv-cell.util.js';
import { readImportPhone } from './customer-import.contact.js';
import type { ImportJobOptions, ImportRowIssue } from './import.types.js';

/** One optional column per kind (AUT-4905), in the order in which they become the preferred number. */
const PHONE_KIND_COLUMNS = [
  { field: 'phone_mobile', kind: CustomerPhoneKind.MOBILE },
  { field: 'phone_home', kind: CustomerPhoneKind.HOME },
  { field: 'phone_work', kind: CustomerPhoneKind.WORK },
  { field: 'phone_other', kind: CustomerPhoneKind.OTHER },
] as const;

export type CustomerPhoneKindField =
  (typeof PHONE_KIND_COLUMNS)[number]['field'];

/** Only supplied cells are present. */
export type CustomerPhoneKindFields = Partial<
  Record<CustomerPhoneKindField, string>
>;

export const PHONE_KIND_FIELDS: readonly CustomerPhoneKindField[] =
  PHONE_KIND_COLUMNS.map((column) => column.field);

export type ImportedPhonePlan = {
  /** The whole list after the row, preferred number first. */
  next: CustomerPhone[];
  changed: boolean;
  /** Columns whose number found no free place. */
  dropped: ('phone' | CustomerPhoneKindField)[];
};

type PhoneOptions = Pick<ImportJobOptions, 'fill_empty_only'>;

type IncomingPhone = {
  field: CustomerPhoneKindField;
  kind: CustomerPhoneKind;
  phone: string;
};

function filledText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function readCustomerPhoneKindFields(
  record: Record<string, string>,
  mapping: Record<string, string>,
  warnings: ImportRowIssue[],
): CustomerPhoneKindFields {
  const fields: CustomerPhoneKindFields = {};
  for (const { field } of PHONE_KIND_COLUMNS) {
    const phone = readImportPhone(
      cell(record, mapping, field),
      warnings,
      field,
    );
    if (phone) {
      fields[field] = phone;
    }
  }
  return fields;
}

/** The numbers of the kind columns; of the same number twice the first column counts. */
function incomingPhones(payload: Record<string, unknown>): IncomingPhone[] {
  const incoming: IncomingPhone[] = [];
  for (const { field, kind } of PHONE_KIND_COLUMNS) {
    const phone = filledText(payload[field]);
    if (phone && !incoming.some((entry) => isSamePhone(entry.phone, phone))) {
      incoming.push({ field, kind, phone });
    }
  }
  return incoming;
}

function isSameList(a: CustomerPhone[], b: CustomerPhone[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      ({ phone, kind, note }, index) =>
        phone === b[index].phone &&
        kind === b[index].kind &&
        note === b[index].note,
    )
  );
}

/**
 * The list after the `phone` column; fill-empty keeps a stored preferred number. A replaced number that a kind column
 * names stays as a further one. Without a free place for it, `phone` is the column that does not fit.
 */
function withImportedPreferred(
  stored: CustomerPhone[],
  payload: Record<string, unknown>,
  incoming: IncomingPhone[],
  fillOnly: boolean,
): Pick<ImportedPhonePlan, 'next' | 'dropped'> {
  const phone = filledText(payload.phone);
  if (!phone || (fillOnly && stored.length > 0)) {
    return { next: [...stored], dropped: [] };
  }
  const next = withPreferredPhone(stored, phone);
  const isReplaced = (entry: { phone: string }) =>
    isSamePhone(entry.phone, stored[0]?.phone);
  if (next.some(isReplaced) || !incoming.some(isReplaced)) {
    return { next, dropped: [] };
  }
  return next.length < CUSTOMER_PHONE_LIMIT
    ? { next: [...next, stored[0]], dropped: [] }
    : { next: [...stored], dropped: ['phone'] };
}

/**
 * The numbers of a customer after an import row. Create, update, dry run and preview all ask this function, so a
 * repeated import changes nothing. Numbers that the file does not name are never removed.
 */
export function planImportedPhones(
  stored: CustomerPhone[],
  payload: Record<string, unknown>,
  options: PhoneOptions,
): ImportedPhonePlan {
  const fillOnly = options.fill_empty_only === true;
  const incoming = incomingPhones(payload);
  const { next, dropped } = withImportedPreferred(
    stored,
    payload,
    incoming,
    fillOnly,
  );
  // Like supplier contacts: fill-empty adds numbers only to a customer without further ones.
  const keepsList = fillOnly && stored.length > 1;
  for (const { field, kind, phone } of incoming) {
    const known = next.findIndex((entry) => isSamePhone(entry.phone, phone));
    if (known >= 0) {
      const entry = next[known];
      next[known] = {
        ...entry,
        kind: fillOnly ? (entry.kind ?? kind) : kind,
      };
    } else if (!keepsList && next.length < CUSTOMER_PHONE_LIMIT) {
      next.push({ phone, kind, note: null });
    } else if (!keepsList) {
      dropped.push(field);
    }
  }
  return { next, changed: !isSameList(stored, next), dropped };
}

export type ImportedPhoneChange = {
  field: string;
  old: string | null;
  new: string | null;
};

/** What the row writes, per column of the file. A kind column only adds, so it has no old value. */
export function importedPhoneChanges(
  stored: CustomerPhone[],
  payload: Record<string, unknown>,
  options: PhoneOptions,
): ImportedPhoneChange[] {
  const { next } = planImportedPhones(stored, payload, options);
  const changes: ImportedPhoneChange[] = [];
  const oldPhone = stored[0]?.phone ?? null;
  const newPhone = next[0]?.phone ?? null;
  if (filledText(payload.phone) && oldPhone !== newPhone) {
    changes.push({ field: 'phone', old: oldPhone, new: newPhone });
  }
  for (const { field, kind, phone } of incomingPhones(payload)) {
    const written = (list: CustomerPhone[]) =>
      list.find(
        (entry) => entry.kind === kind && isSamePhone(entry.phone, phone),
      );
    const added = written(next);
    if (added && !written(stored)) {
      changes.push({ field, old: null, new: added.phone });
    }
  }
  return changes;
}
