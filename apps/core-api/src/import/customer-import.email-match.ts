import type { NormalizedCustomerRow } from './import.types.js';

/** Warning of a row whose e-mail already belongs to a customer of another name. */
export const CUSTOMER_EMAIL_IN_USE = 'CUSTOMER_EMAIL_IN_USE';

/** Who already holds a row's e-mail, stored on the dry-run row for the report and the choice. */
export type CustomerEmailMatch = {
  name: string;
  external_id: string | null;
  email: string;
  /** Existing customer the row may be merged into on request. */
  customer_id: string | null;
  /** True when the Inhaber may choose "same customer" before apply. */
  selectable: boolean;
};

export type EmailHolderInFile = {
  nameKey: string;
  name: string;
  external_id: string;
};

type NameFields = Pick<
  NormalizedCustomerRow,
  'type' | 'company_name' | 'first_name' | 'last_name'
>;

export function customerNameKey(row: NameFields): string {
  if (row.type === 'COMPANY' && row.company_name) {
    return `company:${row.company_name.trim().toLowerCase()}`;
  }
  return `person:${row.first_name?.trim().toLowerCase()}|${row.last_name?.trim().toLowerCase()}`;
}

export function customerDisplayName(row: NameFields): string {
  if (row.type === 'COMPANY' && row.company_name) {
    return row.company_name.trim();
  }
  return [row.first_name, row.last_name]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '' && part !== '-')
    .join(' ');
}

/** A stored customer without any name has no "other name" that could be overwritten. */
export function hasOtherName(holder: NameFields, row: NameFields): boolean {
  return (
    customerDisplayName(holder) !== '' &&
    customerNameKey(holder) !== customerNameKey(row)
  );
}

export function emailInUseWarning() {
  return {
    code: CUSTOMER_EMAIL_IN_USE,
    message:
      'Email already belongs to another customer; imported without email unless "same customer" is chosen',
    field: 'email',
  };
}

/** Old and new name of an update that renames an existing customer. */
export function customerNameChange(
  existing: Record<string, unknown> | undefined,
  row: NormalizedCustomerRow,
): { name_change?: { from: string; to: string } } {
  if (!existing) {
    return {};
  }
  const from = customerDisplayName(existing as NameFields);
  const to = customerDisplayName(row);
  return from === to ? {} : { name_change: { from, to } };
}
