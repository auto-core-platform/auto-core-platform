import type { ImportRowIssue } from './import.types.js';

/** Warning of a row that matches an existing supplier by e-mail alone. */
export const VENDOR_EMAIL_IN_USE = 'VENDOR_EMAIL_IN_USE';

export type VendorEmailHolder = {
  id: string;
  name: string;
  account_number: string | null;
};

/** Who already holds a row's e-mail, stored on the dry-run row for the report and the choice. */
export type VendorEmailMatch = {
  name: string;
  account_number: string | null;
  email: string;
  vendor_id: string;
  selectable: true;
};

function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Account and supplier numbers decide; an e-mail alone is only a hint. It updates a holder
 * silently only when the name is the same, the holder has no account number yet and no other
 * row of the file targets it. Every other holder is returned for the "own supplier" or "same
 * supplier" choice.
 */
export function resolveVendorEmailHolder(
  name: string,
  holders: readonly VendorEmailHolder[],
  claimedVendorIds: ReadonlySet<string>,
): { entityId: string | null; holder: VendorEmailHolder | null } {
  const sameName = holders.filter(
    (holder) => nameKey(holder.name) === nameKey(name),
  );
  const unnumbered = sameName.find(
    (holder) =>
      !holder.account_number?.trim() && !claimedVendorIds.has(holder.id),
  );
  if (unnumbered) {
    return { entityId: unnumbered.id, holder: null };
  }
  return { entityId: null, holder: sameName[0] ?? holders[0] ?? null };
}

export function vendorEmailInUseWarning(): ImportRowIssue {
  return {
    code: VENDOR_EMAIL_IN_USE,
    message:
      'Email already belongs to another supplier; imported as own supplier unless "same supplier" is chosen',
    field: 'email',
  };
}

export function vendorEmailMatch(
  holder: VendorEmailHolder,
  email: string,
): VendorEmailMatch {
  return {
    name: holder.name,
    account_number: holder.account_number,
    email,
    vendor_id: holder.id,
    selectable: true,
  };
}

/** Old and new name of a row that renames an existing supplier. */
export function vendorNameChange(
  from: string | undefined,
  to: string,
): { name_change?: { from: string; to: string } } {
  return from === undefined || from === to ? {} : { name_change: { from, to } };
}
