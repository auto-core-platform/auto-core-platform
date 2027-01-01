import { normalizePhone } from '../customer/customer-phone.util.js';
import { findStoredPhone } from '../customer/customer-phones.js';
import { ERASED_BOOKING_EMAIL } from '../custom-fields/customer-erasure-residue.js';

/** AUT-3778: what an online request says about the person, compared with the customer record. */
export type RequesterContact = {
  customer_name: string;
  phone: string | null;
  email_normalized?: string | null;
};

export type RequesterCustomer =
  | {
      first_name?: string | null;
      last_name?: string | null;
      company_name?: string | null;
      phone?: string | null;
      /** AUT-4905: only where the caller loads it; without it the preferred number alone counts. */
      further_phones?: unknown;
    }
  | null
  | undefined;

const fold = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');

function nameDiffers(name: string, customer: RequesterCustomer): boolean {
  const first = customer?.first_name ?? '';
  const last = customer?.last_name ?? '';
  return ![`${first} ${last}`, `${last} ${first}`, customer?.company_name ?? '']
    .map(fold)
    .includes(fold(name));
}

/**
 * AUT-3816: whether the requester is the order's customer, by verified e-mail or by name. The number does not
 * count: a known customer may call from a new one.
 */
export function requesterMatchesCustomer(
  request: RequesterContact,
  customer: (NonNullable<RequesterCustomer> & { email?: string | null }) | null,
): boolean {
  if (!customer) return false;
  const email = customer.email?.trim().toLowerCase();
  return (
    (Boolean(email) && email === request.email_normalized?.toLowerCase()) ||
    !nameDiffers(request.customer_name, customer)
  );
}

/** Company name, else first and last name; null without a customer or a name. */
export function customerDisplayName(
  customer: RequesterCustomer,
): string | null {
  if (!customer) return null;
  const person =
    `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim();
  return customer.company_name?.trim() || person || null;
}

/** The requested number when it is not the customer's preferred one, else null. */
export function newRequesterPhone(
  request: RequesterContact,
  customer: RequesterCustomer,
): string | null {
  const requested = normalizePhone(request.phone);
  if (!requested || requested === normalizePhone(customer?.phone)) return null;
  return request.phone?.trim() ?? null;
}

/** The requested number when the customer has it neither as preferred nor as a further number, else null (AUT-4905). */
export function unknownRequesterPhone(
  request: RequesterContact,
  customer: RequesterCustomer,
): string | null {
  const phone = newRequesterPhone(request, customer);
  const stored = findStoredPhone(
    {
      phone: customer?.phone ?? null,
      further_phones: customer?.further_phones,
    },
    phone,
  );
  return stored === null ? phone : null;
}

/** Name and number to show on the order when either differs from the customer; null otherwise. */
export function deviatingRequester(
  request: RequesterContact,
  customer: RequesterCustomer,
): { name: string; phone: string | null } | null {
  if (request.email_normalized === ERASED_BOOKING_EMAIL) return null;
  const differs =
    nameDiffers(request.customer_name, customer) ||
    unknownRequesterPhone(request, customer) !== null;
  return differs
    ? {
        name: request.customer_name.trim(),
        phone: request.phone?.trim() || null,
      }
    : null;
}
